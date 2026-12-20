import type { ReactElement } from 'react'
import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
/**
 * 会话相位的 1s 轮询（v0.25 稳态开销治理）。
 *
 * 这条轮询每 tick 发一次 HTTP 请求，然后把**新解析出来的 JSON 对象**塞进 state ——
 * 一个开着不管的 blank 会话于是每秒重渲染一次；而且它不看页面可见性。这里钉住：
 * 1. 隐藏的页面不发请求，回到可见立刻补一次；
 * 2. 答案没变就不写 state（渲染次数不涨），但轮询本身仍在跑；
 * 3. 相位翻成非 blank 停表之后，「回到可见」不得把它唤醒。
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sessionPhase } from '../../src/client/shell/api.ts'
import { useSessionPhase } from '../../src/client/shell/session-phase.ts'
import { renderRoot, setupReactAct } from '../test-utils.ts'
import '../browser-globals.ts'

setupReactAct()

vi.mock('../../src/client/shell/api.ts', () => ({
  sessionPhase: vi.fn(async () => ({ blank: true })),
}))

/** 渲染次数：state 没变时 React 不该重跑组件体。 */
let renders = 0

function Probe({ sessionId }: { sessionId: string | undefined }): ReactElement {
  const phase = useSessionPhase(sessionId)
  renders += 1
  return createElement('span', {
    'data-phase': phase === undefined
      ? 'pending'
      : String(phase.blank),
  })
}

/** 让已发出的 promise 落地（假表下 1s 周期不会自己走）。 */
async function settle(): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
}

async function advance(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

function phaseText(container: HTMLElement): string | null {
  return container.querySelector('[data-phase]')?.getAttribute('data-phase') ?? null
}

/** 隐藏/恢复页面：实现读 `document.hidden`。 */
function setPageHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  })
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  })
}

describe('useSessionPhase backoff', () => {
  let unmount: (() => void) | undefined
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(sessionPhase).mockReset()
    vi.mocked(sessionPhase).mockImplementation(async () => ({ blank: true }))
  })
  afterEach(() => {
    act(() => { unmount?.() })
    unmount = undefined
    Reflect.deleteProperty(document, 'hidden')
    Reflect.deleteProperty(document, 'visibilityState')
    vi.useRealTimers()
  })

  it('backs off 1s → 5s while blank is unchanged and never exceeds the cap', async () => {
    const view = renderRoot(createElement(Probe, { sessionId: 's1' }))
    unmount = view.unmount
    await settle()
    // 首次读取在 t=0；第一次读回时还没有「上一次」相位，所以间隔留在 1s，之后每次没变就 ×1.5。
    await advance(1_000)
    expect(vi.mocked(sessionPhase)).toHaveBeenCalledTimes(2)
    await advance(1_500)
    expect(vi.mocked(sessionPhase)).toHaveBeenCalledTimes(3)
    await advance(2_250)
    expect(vi.mocked(sessionPhase)).toHaveBeenCalledTimes(4)
    await advance(3_375)
    expect(vi.mocked(sessionPhase)).toHaveBeenCalledTimes(5)
    await advance(5_000)
    expect(vi.mocked(sessionPhase)).toHaveBeenCalledTimes(6)
    await advance(4_999)
    expect(vi.mocked(sessionPhase)).toHaveBeenCalledTimes(6)
    await advance(1)
    expect(vi.mocked(sessionPhase)).toHaveBeenCalledTimes(7)
  })

  it('arms no timer while hidden and returns to the fast cadence on visibilitychange', async () => {
    const view = renderRoot(createElement(Probe, { sessionId: 's1' }))
    unmount = view.unmount
    await settle()
    for (let i = 0; i < 6; i++) await advance(5_000) // fully backed off
    const before = vi.mocked(sessionPhase).mock.calls.length
    act(() => { setPageHidden(true); document.dispatchEvent(new Event('visibilitychange')) })
    act(() => { window.dispatchEvent(new Event('focus')) })
    await advance(60_000)
    expect(vi.mocked(sessionPhase).mock.calls.length, '隐藏期间零请求').toBe(before)
    expect(vi.getTimerCount(), '隐藏期间不挂定时器').toBe(0)
    act(() => { setPageHidden(false); document.dispatchEvent(new Event('visibilitychange')) })
    await settle()
    expect(vi.mocked(sessionPhase).mock.calls.length, '回到可见立刻补一次').toBe(before + 1)
    await advance(1_500)
    expect(vi.mocked(sessionPhase).mock.calls.length, '间隔重置回快节奏（1s×1.5，而不是 5s）').toBe(before + 2)
  })

  it('refreshes at once when the window regains focus', async () => {
    const view = renderRoot(createElement(Probe, { sessionId: 's1' }))
    unmount = view.unmount
    await settle()
    for (let i = 0; i < 4; i++) await advance(5_000)
    const before = vi.mocked(sessionPhase).mock.calls.length
    act(() => { window.dispatchEvent(new Event('focus')) })
    await settle()
    expect(vi.mocked(sessionPhase).mock.calls.length).toBe(before + 1)
    await advance(1_500)
    expect(vi.mocked(sessionPhase).mock.calls.length, 'focus 也把间隔重置回快节奏').toBe(before + 2)
  })
})

describe('useSessionPhase', () => {
  let unmount: (() => void) | undefined

  beforeEach(() => {
    vi.useFakeTimers()
    renders = 0
    vi.mocked(sessionPhase).mockReset()
    vi.mocked(sessionPhase).mockImplementation(async () => ({ blank: true }))
  })

  afterEach(() => {
    act(() => { unmount?.() })
    unmount = undefined
    Reflect.deleteProperty(document, 'hidden')
    Reflect.deleteProperty(document, 'visibilityState')
    vi.useRealTimers()
  })

  it('does not write state when the phase answer is unchanged', async () => {
    const view = renderRoot(createElement(Probe, { sessionId: 's1' }))
    unmount = view.unmount
    await settle()
    expect(phaseText(view.container)).toBe('true')
    expect(vi.mocked(sessionPhase)).toHaveBeenCalledTimes(1)
    const rendersAfterFirstRead = renders

    // 一个 tick 一次 act：React 不会把 5 次 tick 的更新并成一批，因此「每秒重渲染一次」
    // 在旧实现下会实打实地涨 5 次。退避之后 30s 内只有 1+(1,1.5,2.3,3.4,5…) 次请求。
    for (let tick = 0; tick < 30; tick++) await advance(1_000)
    const calls = vi.mocked(sessionPhase).mock.calls.length
    expect(calls, '轮询本身仍在跑').toBeGreaterThan(3)
    expect(calls, '退避后远少于每秒一次（旧实现 31 次）').toBeLessThan(12)
    expect(renders, 'blank 没翻转 → 一次都不该重渲染').toBe(rendersAfterFirstRead)
    expect(phaseText(view.container)).toBe('true')
  })

  it('skips the fetch while the page is hidden and resumes on visibilitychange', async () => {
    setPageHidden(true)
    const view = renderRoot(createElement(Probe, { sessionId: 's1' }))
    unmount = view.unmount
    await settle()
    await advance(5_000)
    expect(vi.mocked(sessionPhase), '隐藏期间一次请求都不发').not.toHaveBeenCalled()
    expect(vi.getTimerCount(), '隐藏挂载时从不挂定时器').toBe(0)
    expect(phaseText(view.container), '没读到就停在 pending').toBe('pending')

    act(() => {
      setPageHidden(false)
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await settle()
    expect(vi.mocked(sessionPhase), '回到可见立刻补一次').toHaveBeenCalledTimes(1)
    expect(phaseText(view.container)).toBe('true')
  })

  it('does not wake a poller that already stopped on a non-blank phase', async () => {
    vi.mocked(sessionPhase).mockImplementation(async () => ({ blank: false }))
    const view = renderRoot(createElement(Probe, { sessionId: 's1' }))
    unmount = view.unmount
    await settle()
    expect(phaseText(view.container)).toBe('false')
    expect(vi.mocked(sessionPhase), '非 blank 即停表').toHaveBeenCalledTimes(1)
    const rendersAfterFirstRead = renders

    act(() => {
      setPageHidden(true)
      document.dispatchEvent(new Event('visibilitychange'))
    })
    act(() => {
      setPageHidden(false)
      document.dispatchEvent(new Event('visibilitychange'))
    })
    act(() => { window.dispatchEvent(new Event('focus')) })
    await advance(3_000)
    expect(vi.mocked(sessionPhase), '停表之后不得被可见性事件唤醒').toHaveBeenCalledTimes(1)
    expect(renders).toBe(rendersAfterFirstRead)
  })

  it('degrades to non-blank when the route is unavailable', async () => {
    vi.mocked(sessionPhase).mockRejectedValue(new Error('unsupported'))
    const view = renderRoot(createElement(Probe, { sessionId: 's1' }))
    unmount = view.unmount
    await settle()
    expect(phaseText(view.container), '降级为非 blank').toBe('false')
    act(() => { window.dispatchEvent(new Event('focus')) })
    await advance(3_000)
    expect(vi.mocked(sessionPhase), '降级即停表').toHaveBeenCalledTimes(1)
  })
})
