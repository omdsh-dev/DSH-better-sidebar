import type { TasksGraphProps } from '../../src/client/tasks/tasks-graph.tsx'
import type { TasksAgentNode } from '../../src/client/tasks/tasks-model.ts'
import type { RenderedRoot } from '../test-utils.ts'
import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
/**
 * The built-in graph's input contract: drive the mounted component and read the
 * painted transform. Only its viewport measurements and frame clock are supplied.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from '../../src/client/locales/index.ts'
import { TasksGraph } from '../../src/client/tasks/tasks-graph.tsx'
import { renderRoot, setupReactAct } from '../test-utils.ts'

setupReactAct()
let mounted: RenderedRoot | undefined
function unmount(): void {
  mounted?.unmount()
  mounted = undefined
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
  })
  vi.stubGlobal('matchMedia', () => ({ matches: true })) // reduced motion: refit snaps
})
afterEach(() => {
  unmount()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function element(parent: ParentNode, selector: string): HTMLElement {
  const found = parent.querySelector<HTMLElement>(selector)
  if (found === null)
    throw new Error(`Missing graph element: ${selector}`)
  return found
}

function wheel(target: Element, init: WheelEventInit): boolean {
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  return event.defaultPrevented
}

function pointer(target: EventTarget, type: string, x: number, y: number): void {
  target.dispatchEvent(new PointerEvent(type, {
    bubbles: true,
    pointerId: 1,
    clientX: x,
    clientY: y,
  }))
}

function frame(): void {
  act(() => { vi.advanceTimersToNextFrame() })
}

function nodes(id: string): TasksAgentNode[] {
  const root: TasksAgentNode = {
    kind: 'agent',
    id,
    label: id,
    depth: 0,
    state: 'running',
    activity: 'running',
    current: true,
  }
  return [
    root,
    {
      ...root,
      id: 'child',
      label: 'Child',
      parentId: id,
      depth: 1,
      state: 'done',
      activity: 'inactive',
      current: false,
    },
  ]
}

function mount() {
  const props: TasksGraphProps = {
    nodes: nodes('root'),
    rootId: 'root',
    mode: 'graph',
    folded: false,
    onNodeInfo: vi.fn(),
    onWorkflowInfo: vi.fn(),
    onOpenTask: vi.fn(),
    onModeChange: vi.fn(),
    onExpandGroup: vi.fn(),
    onFoldNode: vi.fn(),
    onToggleFold: vi.fn(),
  }
  const view = renderRoot(createElement(TasksGraph, props))
  mounted = view
  const canvas = element(view.container, '[role="group"]')
  const controls = element(canvas, '[data-graph-controls]')
  const button = (key: 'tasksZoomIn' | 'tasksZoomOut' | 'tasksZoomFit') => element(controls, `button[aria-label="${t(key)}"]`)
  const layer = element(canvas, 'div[style*="transform"]')
  const pose = () => {
    const match = /^translate\(([^,]+)px, ([^)]+)px\) scale\(([^)]+)\)$/.exec(layer.style.transform)
    if (!match)
      throw new Error(`Unexpected transform: ${layer.style.transform}`)
    return {
      x: Number(match[1]),
      y: Number(match[2]),
      k: Number(match[3]),
    }
  }
  const box = {
    width: 400,
    height: 300,
    left: 53,
    top: 37,
  }
  Object.defineProperties(canvas, {
    clientWidth: {
      get: () => box.width,
    },
    clientHeight: {
      get: () => box.height,
    },
  })
  vi.spyOn(canvas, 'getBoundingClientRect').mockImplementation(() => new DOMRect(box.left, box.top, box.width, box.height))
  act(() => { button('tasksZoomFit').click() })
  const reroot = (id: string) => view.rerender(createElement(TasksGraph, {
    ...props,
    rootId: id,
    nodes: nodes(id),
  }))
  return {
    canvas,
    controls,
    button,
    box,
    pose,
    reroot,
  }
}

describe('built-in Tasks canvas input', () => {
  it('pans both axes over cards, normalizing pixel, line and viewport-page deltas', () => {
    const { canvas, pose } = mount()
    const card = element(canvas, '[data-graph-node="root"]')
    const start = pose()
    expect(wheel(card, { deltaX: 5, deltaY: -3 })).toBe(true)
    wheel(card, { deltaMode: 1, deltaX: 1, deltaY: 0.5 }) // (16, 8) px
    wheel(card, { deltaMode: 2, deltaX: 0.05, deltaY: -0.1 }) // (20, -30) px
    expect(pose()).toEqual(start)
    frame()
    expect(pose().x).toBeCloseTo(start.x - 41)
    expect(pose().y).toBeCloseTo(start.y + 25)
    expect(pose().k).toBe(start.k)
  })

  it.each([-1, 1])('limits a pinch burst to a factor of 1.06 per frame, anchored at the cursor (direction %i)', (direction) => {
    const { canvas, pose, box } = mount()
    const [mx, my] = [90, 80] // local cursor; the sidebar is not at the window origin
    for (let f = 0; f < 2; f++) {
      const start = pose()
      for (let i = 0; i < 5; i++) {
        wheel(canvas, {
          ctrlKey: true,
          deltaY: direction * 1e4,
          clientX: box.left + mx,
          clientY: box.top + my,
        })
      }
      expect(pose()).toEqual(start)
      frame()
      const end = pose()
      expect(end.k).toBeCloseTo(start.k * (direction < 0
        ? 1.06
        : 1 / 1.06), 8)
      expect((mx - end.x) / end.k).toBeCloseTo((mx - start.x) / start.k, 8)
      expect((my - end.y) / end.k).toBeCloseTo((my - start.y) / start.k, 8)
    }
  })

  it('leaves wheel native on the toolbar and nested card buttons, and exposes the gesture help', () => {
    const { canvas, controls, pose } = mount()
    const start = pose()
    expect(canvas.getAttribute('aria-description')).toBe(t('tasksCanvasHint'))
    expect(controls.title).toBe(t('tasksCanvasHint'))
    for (const target of [
      controls,
      element(controls, 'button'),
      element(canvas, '[data-graph-node="child"] button'),
    ]) {
      expect(wheel(target, { deltaY: 40 })).toBe(false)
    }
    frame()
    expect(pose()).toEqual(start)
  })

  it('lets the toolbar supersede a queued wheel and zooms by absolute ten-point steps about the center', () => {
    const { canvas, pose, box, button } = mount()
    const start = pose()
    const plus = button('tasksZoomIn')
    const minus = button('tasksZoomOut')
    act(() => {
      wheel(canvas, { deltaX: 40, deltaY: -15 })
      plus.click(); plus.click(); minus.click() // all before another render
    })
    frame()
    const end = pose()
    expect(end.k).toBeCloseTo(start.k + 0.1, 8)
    expect((box.width / 2 - end.x) / end.k).toBeCloseTo((box.width / 2 - start.x) / start.k, 8)
    expect((box.height / 2 - end.y) / end.k).toBeCloseTo((box.height / 2 - start.y) / start.k, 8)
    act(() => { for (let i = 0; i < 20; i++) plus.click() })
    expect(pose().k).toBe(2)
    act(() => { for (let i = 0; i < 20; i++) minus.click() })
    expect(pose().k).toBe(0.4)
  })

  it('ignores a hidden canvas and drops the pending wheel if it hides before paint', () => {
    const { canvas, pose, box } = mount()
    const start = pose()
    expect(wheel(canvas, { deltaY: 40 })).toBe(true)
    box.height = 0
    frame()
    expect(wheel(canvas, { ctrlKey: true, deltaY: -50 })).toBe(false)
    box.height = 300
    frame()
    expect(pose()).toEqual(start)
  })

  it('does not replay an old wheel after refit or an old drag after rerooting while hidden', () => {
    const { canvas, button, box, pose, reroot } = mount()
    const fit = pose()
    act(() => { button('tasksZoomIn').click() })
    expect(pose().k).toBeGreaterThan(fit.k)
    act(() => {
      wheel(canvas, { deltaX: 25 })
      canvas.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    frame()
    expect(pose()).toEqual(fit)

    act(() => { pointer(canvas, 'pointerdown', 10, 10); pointer(window, 'pointermove', 60, 70) })
    box.width = 0
    reroot('next-root') // even when fit cannot measure, the previous root no longer owns input
    box.width = 400
    act(() => { pointer(window, 'pointermove', 95, 100); pointer(window, 'pointerup', 95, 100) })
    frame()
    expect(pose()).toEqual(fit)
    wheel(canvas, { deltaX: 8 })
    frame()
    expect(pose().x).toBeCloseTo(fit.x - 8)
  })

  it.each(['drag', 'wheel', 'glide'])('disposes a pending %s on unmount without leaking listeners or frames', (gesture) => {
    const { canvas, button } = mount()
    // The host's running-state dot can own a frame before the gesture begins.
    const framesBeforeGesture = vi.getTimerCount()
    act(() => {
      if (gesture === 'drag') {
        pointer(canvas, 'pointerdown', 1, 1); pointer(window, 'pointermove', 55, 60)
      }
      else if (gesture === 'wheel') {
        wheel(canvas, { deltaY: 10 })
      }
      else {
        vi.stubGlobal('matchMedia', () => ({ matches: false }))
        button('tasksZoomFit').click()
      }
    })
    expect(vi.getTimerCount()).toBe(framesBeforeGesture + 1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
    expect(wheel(canvas, { deltaY: 10 })).toBe(false)
    pointer(window, 'pointermove', 75, 85)
    expect(vi.getTimerCount()).toBe(0)
  })
})
