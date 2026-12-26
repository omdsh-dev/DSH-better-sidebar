import type { RefObject } from 'react'
import type { WindowControlsOverlayLike } from '../../src/client/shell/viewport-inset.ts'
import { createElement, createRef, Fragment } from 'react'
import { act } from 'react-dom/test-utils'
/**
 * The persistent floating window (floating-window.tsx): its dismissal contract
 * (close button + Escape ONLY — no outside click, no blur, no anchor
 * observer), its two gestures (title-bar drag, edge/corner resize with a
 * floor), and the bounded scrolling body that makes a long job output
 * readable.
 *
 * jsdom has no layout engine, so geometry is asserted through the element's
 * inline box (which the component writes) and through pointer-event maths —
 * the real pixels are covered by the mount lane and the 3080 self-check.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FloatingWindow } from '../../src/client/shell/floating-window.tsx'
import {
  setViewportInsetSourceForTests,

} from '../../src/client/shell/viewport-inset.ts'
import { renderRoot, setupReactAct } from '../test-utils.ts'

setupReactAct()

/** The portaled window element. */
function frame(): HTMLElement {
  const node = document.querySelector('[data-floating-window]')
  if (node === null)
    throw new Error('no floating window rendered')
  return node as HTMLElement
}

/** The inline box the component wrote (jsdom performs no layout). */
function box(): { left: number, top: number, width: number, height: number } {
  const style = frame().style
  return {
    left: Number.parseFloat(style.left),
    top: Number.parseFloat(style.top),
    width: Number.parseFloat(style.width),
    height: Number.parseFloat(style.height),
  }
}

/** Dispatch one pointer event with coordinates. */
function pointer(target: EventTarget, type: string, x: number, y: number): void {
  const event = new Event(type, { bubbles: true, cancelable: true }) as Event & {
    clientX?: number
    clientY?: number
    button?: number
    pointerId?: number
  }
  Object.assign(event, {
    clientX: x,
    clientY: y,
    button: 0,
    pointerId: 1,
  })
  target.dispatchEvent(event)
}

let closed = 0

beforeEach(() => {
  closed = 0
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1_000 })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
  // The chrome's copy is localized: pin the language so the close button's
  // accessible name is the zh one (the other specs do the same).
  Object.defineProperty(globalThis.navigator, 'language', { value: 'zh-CN', configurable: true })
})

afterEach(() => {
  setViewportInsetSourceForTests(undefined)
  document.documentElement.removeAttribute('data-fullscreen')
  document.documentElement.style.removeProperty('--dsh-frame-top-clearance')
  window.dispatchEvent(new Event('resize'))
  vi.unstubAllGlobals()
  for (const el of document.querySelectorAll('body > div')) el.remove()
})

/** Render one window (plus an optional anchor) and return its controls. */
function renderWindow(props: {
  anchor?: HTMLElement | null
  bodyRef?: RefObject<HTMLDivElement>
  footer?: boolean
  actions?: boolean
  initialSize?: { width: number, height: number }
} = {}) {
  const rendered = renderRoot(createElement(FloatingWindow, {
    title: 'bash-1',
    onClose: () => { closed += 1 },
    ...(props.anchor === undefined
      ? {}
      : { anchor: props.anchor }),
    ...(props.bodyRef === undefined
      ? {}
      : { bodyRef: props.bodyRef }),
    ...(props.initialSize === undefined
      ? {}
      : { initialSize: props.initialSize }),
    ...(props.footer === true
      ? {
          footer: createElement('button', { type: 'button' }, 'stop'),
        }
      : {}),
    ...(props.actions === true
      ? {
          actions: createElement('button', { type: 'button' }, 'copy'),
        }
      : {}),
    children: createElement('div', null, 'line 1'),
  }))
  return rendered
}

describe('floatingWindow frame', () => {
  it('coalesces controlled title dragging and flushes the final position on release', () => {
    let nextFrame = 0
    const frames = new Map<number, FrameRequestCallback>()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++nextFrame, callback)
      return nextFrame
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id) })
    const change = vi.fn()
    const view = renderRoot(createElement(FloatingWindow, {
      title: 'Controlled drag',
      onClose: () => {},
      box: {
        left: 100,
        top: 120,
        width: 400,
        height: 300,
      },
      onBoxChange: change,
      children: createElement('p', null, 'Retained body'),
    }))
    try {
      const handle = frame().querySelector('[data-window-handle]')!
      act(() => {
        pointer(handle, 'pointerdown', 100, 100)
        for (let step = 1; step <= 25; step += 1) pointer(window, 'pointermove', 100 + step * 2, 100 + step)
      })
      expect(change).not.toHaveBeenCalled()
      expect(frames.size).toBe(1)
      const scheduled = [
        ...frames.values(),
      ]
      frames.clear()
      act(() => { for (const callback of scheduled) callback(0) })
      expect(change).toHaveBeenCalledExactlyOnceWith({
        left: 150,
        top: 145,
        width: 400,
        height: 300,
      })
      act(() => {
        pointer(window, 'pointermove', 160, 130)
        pointer(window, 'pointermove', 170, 135)
        pointer(window, 'pointerup', 170, 135)
      })
      expect(change).toHaveBeenCalledTimes(2)
      expect(change).toHaveBeenLastCalledWith({
        left: 170,
        top: 155,
        width: 400,
        height: 300,
      })
      expect(frames.size).toBe(0)
    }
    finally { view.unmount() }
  })

  it('renders the title, the actions, the footer and a scrollable body', () => {
    const bodyRef = createRef<HTMLDivElement>()
    const { unmount } = renderWindow({ actions: true, footer: true, bodyRef })
    expect(frame().getAttribute('role')).toBe('dialog')
    expect(frame().getAttribute('aria-label')).toBe('bash-1')
    expect(frame().textContent).toContain('bash-1')
    expect(frame().querySelector('[data-window-handle]')).not.toBeNull()
    expect(frame().querySelector('[data-window-body]')?.getAttribute('data-window-body-layout')).toBe('fill')
    expect(frame().querySelector('[data-window-footer]')).not.toBeNull()
    // The caller's follow-tail hook receives the real scroll container.
    expect(bodyRef.current).toBe(frame().querySelector('[data-window-body]'))
    unmount()
  })

  it('honours an explicit scroll body and attaches the follow-tail ref to it', () => {
    const bodyRef = createRef<HTMLDivElement>()
    const view = renderRoot(createElement(FloatingWindow, {
      title: 'Log',
      onClose: () => {},
      bodyLayout: 'scroll',
      bodyRef,
      children: createElement('pre', null, 'line 1\nline 2'),
    }))
    expect(bodyRef.current?.getAttribute('data-window-body-layout')).toBe('scroll')
    expect(bodyRef.current?.querySelector('pre')?.textContent).toBe('line 1\nline 2')
    view.unmount()
  })

  it('sizes itself from the viewport and centres without an anchor', () => {
    const { unmount } = renderWindow()
    const current = box()
    // 70% × 60% of 1000 × 800.
    expect(current.width).toBe(700)
    expect(current.height).toBe(480)
    expect(current.left).toBe(150)
    unmount()
  })

  it('uses the near-fullscreen form for an unsized window on a narrow viewport', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 })
    const { unmount } = renderWindow()
    expect(box()).toEqual({
      left: 8,
      top: 8,
      width: 374,
      height: 828,
    })
    unmount()
  })

  it('opens next to its anchor, clamped into the viewport', () => {
    const anchor = document.createElement('button')
    document.body.append(anchor)
    anchor.getBoundingClientRect = () => ({
      left: 940,
      top: 700,
      right: 990,
      bottom: 720,
      width: 50,
      height: 20,
      x: 940,
      y: 700,
      toJSON: () => ({}),
    }) as DOMRect
    const { unmount } = renderWindow({ anchor })
    const current = box()
    // The right edge would overflow: the window is pulled back inside.
    expect(current.left + current.width).toBeLessThanOrEqual(1_000 - 8 + 1)
    expect(current.top).toBeGreaterThan(0)
    expect(current.top).toBeLessThan(800)
    unmount()
  })
})

describe('floatingWindow dismissal', () => {
  it('closes on the close button and on Escape', () => {
    const { unmount } = renderWindow()
    const close = frame().querySelector('button[aria-label="关闭"]') as HTMLButtonElement
    expect(close).not.toBeNull()
    act(() => { close.click() })
    expect(closed).toBe(1)
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(closed).toBe(2)
    unmount()
  })

  it('is PERSISTENT: an outside click, a window blur and an anchor observer never close it', () => {
    const observed: Element[] = []
    vi.stubGlobal('IntersectionObserver', class {
      observe(target: Element): void { observed.push(target) }
      disconnect(): void {}
    })
    const anchor = document.createElement('button')
    document.body.append(anchor)
    const { unmount } = renderWindow({ anchor })
    // An outside mousedown: the popover contract would close here.
    act(() => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    act(() => { window.dispatchEvent(new Event('blur')) })
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(closed).toBe(0)
    // No anchor observer is even registered (the window outlives its opener).
    expect(observed).toEqual([])
    expect(document.querySelector('[data-floating-window]')).not.toBeNull()
    unmount()
  })
})

describe('floatingWindow gestures', () => {
  it('drags by the title bar and keeps the whole window on screen', () => {
    const { unmount } = renderWindow()
    const handle = frame().querySelector('[data-window-handle]') as HTMLElement
    const before = box()
    act(() => {
      pointer(handle, 'pointerdown', 500, 100)
      pointer(window, 'pointermove', 420, 160)
      pointer(window, 'pointerup', 420, 160)
    })
    const moved = box()
    expect(moved.left).toBe(before.left - 80)
    expect(moved.top).toBe(before.top + 60)
    expect(moved.width).toBe(before.width)
    // A wild drag cannot hide the window (nor its resize corner): it parks in
    // the viewport's corner instead of hanging off an edge.
    act(() => {
      pointer(handle, 'pointerdown', 420, 160)
      pointer(window, 'pointermove', -5_000, -5_000)
      pointer(window, 'pointerup', -5_000, -5_000)
    })
    expect(box().top).toBe(8)
    expect(box().left).toBe(8)
    // …and the far corner of the box stays inside the viewport.
    expect(box().left + box().width).toBeLessThanOrEqual(1_000 - 8)
    expect(box().top + box().height).toBeLessThanOrEqual(800 - 8)
    unmount()
  })

  it('resizes from the corner and never shrinks below the floor', () => {
    const { unmount } = renderWindow()
    const corner = frame().querySelector('[data-window-resize="both"]') as HTMLElement
    const before = box()
    act(() => {
      pointer(corner, 'pointerdown', 0, 0)
      pointer(corner, 'pointermove', 60, 40)
      pointer(corner, 'pointerup', 60, 40)
    })
    // The per-frame batcher may hold the last move; a flush lands it (the
    // release path does exactly this).
    expect(box().width).toBeGreaterThanOrEqual(before.width)
    expect(box().height).toBeGreaterThanOrEqual(before.height)
    // Dragging far past the floor clamps to the minimum size.
    act(() => {
      pointer(corner, 'pointerdown', 0, 0)
      pointer(corner, 'pointermove', -5_000, -5_000)
      pointer(corner, 'pointerup', -5_000, -5_000)
    })
    expect(box().width).toBe(320)
    expect(box().height).toBe(240)
    unmount()
  })

  it('resizes one axis at a time from the edge handles', () => {
    const { unmount } = renderWindow()
    const right = frame().querySelector('[data-window-resize="x"]') as HTMLElement
    const before = box()
    act(() => {
      pointer(right, 'pointerdown', 0, 0)
      pointer(right, 'pointermove', -100, 90)
      pointer(right, 'pointerup', -100, 90)
    })
    const after = box()
    expect(after.width).toBeLessThan(before.width)
    // The vertical edge handle ignores horizontal travel entirely.
    expect(after.height).toBe(before.height)
    unmount()
  })

  it('does not start a drag from a title-bar control', () => {
    const { unmount } = renderWindow()
    const before = box()
    // The close control lives INSIDE the drag handle: pressing it must not
    // begin a drag (the guard is `target.closest('button, …')`).
    const close = frame().querySelector('button[aria-label="关闭"]') as HTMLButtonElement
    act(() => {
      pointer(close, 'pointerdown', 500, 100)
      pointer(window, 'pointermove', 300, 300)
      pointer(window, 'pointerup', 300, 300)
    })
    expect(box().left).toBe(before.left)
    expect(box().top).toBe(before.top)
    unmount()
  })

  it('renders neither a toolbar nor a footer row when the caller clears them', () => {
    const { unmount } = renderRoot(createElement(FloatingWindow, {
      title: 'empty rows',
      onClose: () => { closed += 1 },
      toolbar: '',
      footer: null,
      children: createElement('div', null, 'body'),
    }))
    expect(frame().querySelector('[data-window-toolbar]')).toBeNull()
    expect(frame().querySelector('[data-window-footer]')).toBeNull()
    unmount()

    const second = renderRoot(createElement(FloatingWindow, {
      title: 'empty arrays',
      onClose: () => { closed += 1 },
      actions: [],
      footer: createElement(Fragment, null),
      children: createElement('div', null, 'body'),
    }))
    expect(frame().querySelector('[data-window-toolbar]')).toBeNull()
    expect(frame().querySelector('[data-window-footer]')).toBeNull()
    second.unmount()
  })
})

describe('floatingWindow controlled shell (S6)', () => {
  /** Render one controlled window and return its root. */
  function renderControlled(props: Record<string, unknown> = {}) {
    return renderRoot(createElement(FloatingWindow, {
      title: 'controlled',
      onClose: () => { closed += 1 },
      box: {
        left: 100,
        top: 60,
        width: 500,
        height: 400,
      },
      children: createElement('div', null, 'body'),
      ...props,
    }))
  }

  it('honours a controlled box and reports drag commits instead of moving itself', () => {
    const changes: Array<{ left: number, top: number, width: number, height: number }> = []
    const { unmount } = renderControlled({
      onBoxChange: (next: typeof changes[number]) => { changes.push(next) },
    })
    expect(box()).toEqual({
      left: 100,
      top: 60,
      width: 500,
      height: 400,
    })
    const handle = frame().querySelector('[data-window-handle]') as HTMLElement
    act(() => {
      pointer(handle, 'pointerdown', 300, 100)
      pointer(window, 'pointermove', 340, 130)
      pointer(window, 'pointerup', 340, 130)
    })
    expect(changes).toHaveLength(1)
    expect(changes[0]).toEqual({
      left: 140,
      top: 90,
      width: 500,
      height: 400,
    })
    // The box did NOT move by itself: only the owner's next render can.
    expect(box()).toEqual({
      left: 100,
      top: 60,
      width: 500,
      height: 400,
    })
    unmount()
  })

  it('uses a controlled z-index', () => {
    const { unmount } = renderControlled({ zIndex: 123 })
    expect(frame().style.zIndex).toBe('123')
    unmount()
  })

  it('caps a controlled edge resize in place instead of shifting the origin', () => {
    const changes: Array<{ left: number, top: number, width: number, height: number }> = []
    const { unmount } = renderControlled({
      box: {
        left: 400,
        top: 300,
        width: 500,
        height: 400,
      },
      onBoxChange: (next: typeof changes[number]) => { changes.push(next) },
    })
    const corner = frame().querySelector('[data-window-resize="both"]') as HTMLElement
    act(() => {
      pointer(corner, 'pointerdown', 0, 0)
      pointer(corner, 'pointermove', 300, 300)
      pointer(corner, 'pointerup', 300, 300)
    })
    expect(changes).toHaveLength(1)
    // No pan: the origin stays put and the size caps at the viewport edge.
    expect(changes[0]).toEqual({
      left: 400,
      top: 300,
      width: 592,
      height: 492,
    })
    unmount()
  })

  it('reports maximize/restore through the controlled callback and renders the maximized state', () => {
    const toggles: boolean[] = []
    const rendered = renderControlled({
      onMaximizeChange: (next: boolean) => { toggles.push(next) },
    })
    const button = frame().querySelector('[data-window-maximize]') as HTMLButtonElement
    expect(button.getAttribute('data-window-maximize')).toBe('maximize')
    act(() => { button.click() })
    expect(toggles).toEqual([true])
    // A controlled maximized state hides the resize handles and swaps the glyph.
    rendered.rerender(createElement(FloatingWindow, {
      title: 'controlled',
      onClose: () => {},
      box: {
        left: 0,
        top: 0,
        width: 1_000,
        height: 800,
      },
      maximized: true,
      onMaximizeChange: (next: boolean) => { toggles.push(next) },
      children: createElement('div', null, 'body'),
    }))
    expect(frame().getAttribute('data-window-maximized')).toBe('true')
    expect(frame().querySelector('[data-window-resize]')).toBeNull()
    const restore = frame().querySelector('[data-window-maximize]') as HTMLButtonElement
    expect(restore.getAttribute('data-window-maximize')).toBe('restore')
    act(() => { restore.click() })
    expect(toggles).toEqual([true, false])
    rendered.unmount()
  })

  it('blocks the close button and Escape while onBeforeClose refuses', () => {
    let allowed = false
    const { unmount } = renderControlled({
      onBeforeClose: () => allowed,
    })
    const close = frame().querySelector('button[aria-label="关闭"]') as HTMLButtonElement
    act(() => { close.click() })
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    // Async guard: flush the microtask before judging the second attempt.
    return Promise.resolve().then(() => {
      expect(closed).toBe(0)
      allowed = true
      act(() => { close.click() })
      return Promise.resolve().then(() => {
        expect(closed).toBe(1)
        unmount()
      })
    })
  })

  it('renders dirty/saving state and puts resource actions on the toolbar, not the title bar', () => {
    const { unmount } = renderControlled({
      dirty: true,
      saving: true,
      actions: createElement('button', { type: 'button' }, 'copy'),
      footer: createElement('button', { type: 'button' }, 'save'),
    })
    expect(frame().querySelector('[data-window-dirty]')).not.toBeNull()
    expect(frame().querySelector('[data-window-saving]')?.textContent).toBe('保存中…')
    const toolbar = frame().querySelector('[data-window-toolbar]') as HTMLElement
    expect(toolbar).not.toBeNull()
    expect(toolbar.textContent).toContain('copy')
    // The toolbar is a sibling of the title bar, not a child of it.
    expect(toolbar.closest('[data-window-handle]')).toBeNull()
    expect(frame().querySelector('[data-window-footer]')?.textContent).toContain('save')
    unmount()
  })
})

describe('floatingWindow unified layer (S6)', () => {
  it('keeps the shared document listener while one window remains, releases it with the last', () => {
    const remove = vi.spyOn(document, 'removeEventListener')
    const one = createElement(FloatingWindow, {
      title: 'one',
      onClose: () => { closed += 1 },
      children: createElement('div', null, 'one'),
    })
    const two = createElement(FloatingWindow, {
      title: 'two',
      onClose: () => { closed += 1 },
      children: createElement('div', null, 'two'),
    })
    const rendered = renderRoot(createElement(Fragment, null, one, two))
    const keydownRemovals = (): number =>
      remove.mock.calls.filter(call => call[0] === 'keydown' && call[2] !== true).length
    // Closing ONE window removes only its own registration: the document
    // listener is the layer's, not the window's, so it must survive.
    rendered.rerender(createElement(Fragment, null, one))
    expect(keydownRemovals()).toBe(0)
    rendered.unmount()
    expect(keydownRemovals()).toBe(1)
    remove.mockRestore()
  })

  it('closes only the topmost window on Escape and raises the clicked one above its siblings', () => {
    const closes: string[] = []
    const { unmount } = renderRoot(createElement(Fragment, null, createElement(FloatingWindow, {
      title: 'bottom',
      onClose: () => { closes.push('bottom') },
      children: createElement('div', null, 'one'),
    }), createElement(FloatingWindow, {
      title: 'top',
      onClose: () => { closes.push('top') },
      children: createElement('div', null, 'two'),
    })))
    const frames = [
      ...document.querySelectorAll<HTMLElement>('[data-floating-window]'),
    ]
    expect(frames).toHaveLength(2)
    const bottomFrame = frames.find(node => node.getAttribute('aria-label') === 'bottom')!
    const topFrame = frames.find(node => node.getAttribute('aria-label') === 'top')!
    expect(Number(topFrame.style.zIndex)).toBeGreaterThan(Number(bottomFrame.style.zIndex))
    // Escape belongs to the TOP window only.
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(closes).toEqual(['top'])
    // A pointer on the bottom window raises it; the next Escape closes it.
    act(() => {
      pointer(bottomFrame.querySelector('[data-window-handle]')!, 'pointerdown', 100, 100)
    })
    expect(Number(bottomFrame.style.zIndex)).toBeGreaterThan(Number(topFrame.style.zIndex))
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(closes).toEqual(['top', 'bottom'])
    unmount()
  })
})

/** A controllable Window Controls Overlay: the shell's native control band. */
function overlayBand(height: number, visible = true): {
  source: WindowControlsOverlayLike
  set: (next: number) => void
  emit: () => void
} {
  let band = height
  const listeners = new Set<() => void>()
  return {
    source: {
      get visible() { return visible },
      getTitlebarAreaRect: () => ({
        x: 0,
        y: 0,
        width: 1_000,
        height: band,
      }),
      addEventListener: (_type, listener) => { listeners.add(listener) },
      removeEventListener: (_type, listener) => { listeners.delete(listener) },
    },
    set(next) { band = next },
    emit() { for (const listener of listeners) listener() },
  }
}

/** Drag the title bar into the top-left corner (the clamp's tightest case). */
function dragToTopLeft(): void {
  const handle = frame().querySelector('[data-window-handle]') as HTMLElement
  act(() => {
    pointer(handle, 'pointerdown', 500, 100)
    pointer(window, 'pointermove', -5_000, -5_000)
    pointer(window, 'pointerup', -5_000, -5_000)
  })
}

/**
 * The desktop shell paints its native window controls OVER the viewport's top
 * band and the page never sees those pointer events (issue #805 measured it).
 * A floating window whose title bar lands there reads as unclosable: the Tasks
 * detail window's × was the report that started this.
 */
describe('floatingWindow keeps its title bar out of the native control band', () => {
  it('lifts an anchored window below the band', () => {
    setViewportInsetSourceForTests(overlayBand(44).source)
    const anchor = document.createElement('button')
    document.body.append(anchor)
    anchor.getBoundingClientRect = () => ({
      left: 100,
      top: 0,
      right: 200,
      bottom: 20,
      width: 100,
      height: 20,
      x: 100,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect
    const { unmount } = renderWindow({ anchor })
    // Without the band the anchor would place it at 26; the floor is 8 + 44.
    expect(box().top).toBe(52)
    unmount()
  })

  it('never drags the window into the band', () => {
    setViewportInsetSourceForTests(overlayBand(44).source)
    const { unmount } = renderWindow()
    dragToTopLeft()
    expect(box().top).toBe(52)
    unmount()
  })

  it('lifts an already-placed window when the band appears', () => {
    const band = overlayBand(0)
    setViewportInsetSourceForTests(band.source)
    const { unmount } = renderWindow()
    dragToTopLeft()
    expect(box().top).toBe(8)
    act(() => { band.set(44); band.emit() })
    expect(box().top).toBe(52)
    unmount()
  })

  it('does not pull the window back up when the band disappears', () => {
    // Deliberate: a window the reader placed must not jump on maximize/restore;
    // the floor only ever guarantees "not inside the band".
    const band = overlayBand(44)
    setViewportInsetSourceForTests(band.source)
    const { unmount } = renderWindow()
    dragToTopLeft()
    expect(box().top).toBe(52)
    act(() => { band.set(0); band.emit() })
    expect(box().top).toBe(52)
    unmount()
  })

  it('caps the height so a tall window still clears the band', () => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 400 })
    setViewportInsetSourceForTests(overlayBand(44).source)
    const { unmount } = renderWindow({
      initialSize: { width: 600, height: 500 },
    })
    const current = box()
    // Asked for 500 but only 400 - 52 (band) - 8 (margin) fits.
    expect(current.height).toBe(340)
    expect(current.top).toBe(52)
    expect(current.top + current.height).toBe(392)
    unmount()
  })

  it('leaves plain browsers untouched when the overlay is a ghost', () => {
    // Headless Chromium and some macOS builds expose the interface with
    // `visible: false`: no band, so the old 8px floor must stay exact.
    setViewportInsetSourceForTests(overlayBand(44, false).source)
    const { unmount } = renderWindow()
    dragToTopLeft()
    expect(box().top).toBe(8)
    unmount()
  })

  it('keeps the maximized title bar and its restore/close controls below the host chrome strip', () => {
    const root = document.documentElement
    root.style.setProperty('--dsh-frame-top-clearance', '40px')
    window.dispatchEvent(new Event('resize'))
    const { unmount } = renderWindow()
    const before = box()
    const maximize = frame().querySelector('[data-window-maximize]') as HTMLButtonElement
    act(() => { maximize.click() })
    expect(frame().getAttribute('data-window-maximized')).toBe('true')
    expect(box()).toEqual({
      left: 0,
      top: 48,
      width: 1_000,
      height: 752,
    })
    const restore = frame().querySelector('[data-window-maximize]') as HTMLButtonElement
    expect(restore.getAttribute('data-window-maximize')).toBe('restore')
    expect(restore.textContent).toContain('缩回窗口化')
    expect(restore.querySelector('svg')).not.toBeNull()
    expect(frame().querySelector('button[aria-label="关闭"]')).not.toBeNull()
    // Pressing the labeled restore action must not start a title-bar drag.
    act(() => {
      pointer(restore, 'pointerdown', 500, 100)
      pointer(window, 'pointermove', 300, 300)
      pointer(window, 'pointerup', 300, 300)
    })
    expect(box()).toEqual({
      left: 0,
      top: 48,
      width: 1_000,
      height: 752,
    })
    act(() => { restore.click() })
    expect(frame().getAttribute('data-window-maximized')).toBe('false')
    expect(box()).toEqual(before)
    unmount()
  })
})
