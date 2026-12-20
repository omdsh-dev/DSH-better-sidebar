/**
 * Resident frame loops: the pass budget, not the panel's refresh rate, decides
 * how often they run (#1355).
 *
 * A display is stubbed as a deterministic rAF driver so the cadence contract is
 * exact: "at 300 Hz, N frames in, this many work passes out". The first case
 * states the regression itself — the same body self-scheduling at 300 Hz pays
 * 300 times a second, five times what a 60 Hz panel costs — and the rest pin
 * the guard that replaces it: 60 passes/s on any panel, nothing while the page
 * is hidden, and a stopped loop that leaves no frame armed.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFrameLoop, RESIDENT_FRAME_FPS } from '../../src/client/shell/frame-loop.ts'

let frames: Map<number, (now: number) => void>
let nextId: number
let clock: number

/** Advance the display by one frame at `hz` and run everything it owed. */
function frame(hz: number): void {
  clock += 1000 / hz
  const due = [
    ...frames.entries(),
  ]
  frames.clear()
  for (const [, callback] of due) callback(clock)
}

beforeEach(() => {
  frames = new Map()
  nextId = 1
  clock = 0
  vi.stubGlobal('requestAnimationFrame', (callback: (now: number) => void) => {
    frames.set(nextId, callback)
    return nextId++
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    frames.delete(id)
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the regression: a resident loop inherits the panel', () => {
  it('self-scheduling at 300 Hz runs the body 300 times a second', () => {
    let passes = 0
    const loop = (): void => {
      passes += 1
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
    for (let i = 0; i < 300; i++) frame(300)
    expect(passes).toBe(300)
    expect(passes).toBe(5 * RESIDENT_FRAME_FPS)
  })
})

describe('createFrameLoop caps the pass rate instead of following the display', () => {
  /** Count passes of a guarded resident loop over `seconds` at `hz`. */
  function passesOn(hz: number, seconds: number, options: { fps?: number, hidden?: () => boolean } = {}): number {
    let passes = 0
    const loop = createFrameLoop(() => {
      passes += 1
      return true
    }, options)
    loop.start()
    for (let i = 0; i < Math.round(seconds * hz); i++) frame(hz)
    return passes
  }

  it('pays ~60 passes a second at 300 Hz', () => {
    expect(passesOn(300, 1)).toBe(60)
  })

  it('leaves a 60 Hz panel exactly as it was', () => {
    expect(passesOn(60, 1)).toBe(60)
  })

  it('never exceeds the cap on a panel that divides it badly', () => {
    // 144 Hz: every whole frame is under budget, so the pass waits for the
    // next one (48/s). Under-shooting is allowed; over-shooting is not.
    expect(passesOn(144, 1)).toBe(48)
    expect(passesOn(240, 1)).toBe(60)
    expect(passesOn(120, 1)).toBe(60)
  })

  it('honours an explicit fps ceiling', () => {
    expect(passesOn(240, 1, { fps: 30 })).toBe(30)
  })

  it('runs nothing while the page is hidden and pays on the first frame back', () => {
    let hidden = true
    let passes = 0
    const loop = createFrameLoop(() => {
      passes += 1
      return true
    }, {
      hidden: () => hidden,
    })
    loop.start()
    for (let i = 0; i < 300; i++) frame(300)
    expect(passes).toBe(0)
    expect(loop.running, 'a hidden page still holds the frame so it can resume').toBe(true)

    hidden = false
    frame(300)
    expect(passes, 'the budget was dropped while hidden').toBe(1)
  })
})

describe('createFrameLoop lifecycle', () => {
  it('stops when the body returns false and leaves no frame armed', () => {
    let passes = 0
    const loop = createFrameLoop(() => {
      passes += 1
      return passes < 2
    })
    loop.start()
    for (let i = 0; i < 300; i++) frame(300)
    expect(passes).toBe(2)
    expect(frames.size).toBe(0)
    expect(loop.running).toBe(false)
  })

  it('lets the body stop the loop from inside without re-arming a frame', () => {
    const loop = createFrameLoop(() => {
      loop.stop()
      return true
    })
    loop.start()
    frame(60)
    expect(loop.running).toBe(false)
    expect(frames.size).toBe(0)
  })

  it('stop() cancels the pending frame, start() resumes on the next one', () => {
    let passes = 0
    const loop = createFrameLoop(() => {
      passes += 1
      return true
    })
    loop.start()
    expect(loop.running).toBe(true)
    loop.stop()
    expect(loop.running).toBe(false)
    expect(frames.size).toBe(0)
    for (let i = 0; i < 60; i++) frame(60)
    expect(passes).toBe(0)

    loop.start()
    frame(60)
    expect(passes, 'a restart pays immediately rather than waiting out a budget').toBe(1)
    loop.stop()
  })

  it('start() is idempotent and stop() before start() is a no-op', () => {
    const loop = createFrameLoop(() => true)
    loop.stop()
    expect(frames.size).toBe(0)
    loop.start()
    loop.start()
    expect(frames.size, 'one armed frame no matter how often start() is called').toBe(1)
    loop.stop()
    expect(frames.size).toBe(0)
  })
})
