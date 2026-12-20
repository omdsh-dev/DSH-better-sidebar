/**
 * Frame-rate guard for RESIDENT frame loops.
 *
 * A `requestAnimationFrame` callback that schedules itself again lives as long
 * as its owner does, so it ticks at the display's refresh rate: 60 passes a
 * second on a 60 Hz panel, 300 on a 300 Hz one. For a loop whose body reads
 * layout — a viewport sync, a geometry guard — that is five times the forced
 * layout for the same answer, and the renderer's main thread saturates while
 * input queues up behind it (#1355).
 *
 * This module is for those loops only. Bounded motion keeps the display
 * cadence: a 300 ms tween ends on its own, so its per-pass cost is bounded by
 * its duration, and capping it would visibly coarsen it on a fast panel. A
 * one-shot request is a latency promise, not a cadence, and stays as it is.
 *
 * {@link createFrameLoop} keeps the rAF chain — a resume still lands on the
 * next display frame — but drops the work passes it cannot pay for out of a
 * 60-per-second budget, and runs nothing while the page is hidden.
 */

/** Work passes per second a resident loop may spend by default. */
export const RESIDENT_FRAME_FPS = 60

/**
 * Share of the budget one pass must consume before it runs. Without slack a
 * 60 Hz panel — 16.6–16.7 ms frames against a 16.67 ms budget — alternates
 * pass/skip and halves every resident loop to 30 fps; with it a 60 Hz panel
 * passes every frame and a 300 Hz one passes every fifth, still 60/s. Panels
 * whose frame interval divides the budget badly round DOWN to the next whole
 * frame (144 Hz → 48/s, 75 Hz → 37.5/s): a guard may under-shoot its cap,
 * never exceed it.
 */
const BUDGET_SLACK = 0.9

export interface FrameLoopOptions {
  /** Work passes per second ceiling. Defaults to {@link RESIDENT_FRAME_FPS}. */
  fps?: number
  /** Page-hidden probe; defaults to `document.hidden` (seam for tests). */
  hidden?: () => boolean
}

export interface FrameLoop {
  /** Arm the loop, or re-arm it after {@link FrameLoop.stop}; idempotent. */
  start: () => void
  /** Cancel the pending frame; idempotent, and safe before {@link FrameLoop.start}. */
  stop: () => void
  /** Whether a frame is armed right now (false again once the loop stopped itself). */
  readonly running: boolean
}

/**
 * Drive a resident loop from `pass`, at most `fps` times per second while the
 * page is visible.
 *
 * `pass` returns whether the loop should keep going: the first `false` stops
 * it, so a loop that reached its goal does not need an external stop. Calling
 * {@link FrameLoop.stop} from inside `pass` also takes effect — the frame
 * chosen after a pass is only armed while the loop is still alive.
 */
export function createFrameLoop(pass: () => boolean, options: FrameLoopOptions = {}): FrameLoop {
  const requested = options.fps
  const fps = requested !== undefined && Number.isFinite(requested) && requested > 0
    ? requested
    : RESIDENT_FRAME_FPS
  const budget = (1000 / fps) * BUDGET_SLACK
  const hidden = options.hidden ?? (() => document.hidden)

  /** Whether the loop should arm another frame. */
  let alive = false
  /** The pending frame, or null when the loop is idle. */
  let frame: number | null = null
  /** Timestamp of the last paid pass; `-Infinity` lets a fresh loop pay at once. */
  let paidAt = Number.NEGATIVE_INFINITY

  const step = (now: number): void => {
    frame = null
    if (!alive)
      return
    if (hidden()) {
      // A hidden page owes the loop nothing: drop the budget so the first
      // frame back pays immediately instead of waiting out an old timestamp.
      paidAt = Number.NEGATIVE_INFINITY
      frame = requestAnimationFrame(step)
      return
    }
    if (now - paidAt < budget) {
      frame = requestAnimationFrame(step)
      return
    }
    paidAt = now
    if (!pass() || !alive)
      return
    frame = requestAnimationFrame(step)
  }

  return {
    start() {
      if (alive)
        return
      alive = true
      paidAt = Number.NEGATIVE_INFINITY
      frame = requestAnimationFrame(step)
    },
    stop() {
      alive = false
      if (frame === null)
        return
      cancelAnimationFrame(frame)
      frame = null
    },
    get running() {
      return frame !== null
    },
  }
}
