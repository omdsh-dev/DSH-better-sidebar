import type { Root } from 'react-dom/client'

import type { FileViewerProps } from '../../src/client/service.ts'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
/**
 * Built-in image viewer component spec: decode -> fit, wheel zoom, pan,
 * pixel grid threshold, context menu passthrough, and failure states.
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ImagePreview } from '../../src/client/builtins/image-preview.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../../src/client/shell/api.ts', () => ({
  downloadUrl: () => 'download://a.png',
}))

const STAGE = {
  left: 0,
  top: 0,
  width: 400,
  height: 300,
  right: 400,
  bottom: 300,
  x: 0,
  y: 0,
}

let mounted: Array<{ root: Root, container: HTMLElement }> = []

afterEach(() => {
  for (const { root, container } of mounted) {
    act(() => { root.unmount() })
    container.remove()
  }
  mounted = []
  vi.unstubAllGlobals()
})

function makeStore(imageMeasureTools: boolean) {
  let enabled = imageMeasureTools
  const listeners = new Set<() => void>()
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    getSnapshot: () => ({
prefs: { imageMeasureTools: enabled },
}),
    setEnabled: (next: boolean) => {
      enabled = next
      for (const listener of listeners) listener()
    },
  }
}

function mount(overrides: Partial<FileViewerProps> = {}): {
  container: HTMLElement
  stage: HTMLElement
} {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  mounted.push({ root, container })
  act(() => {
    root.render(createElement(ImagePreview, {
      ctx: {} as never,
      store: {} as never,
      scope: { sessionId: 's1', cwd: '/ws' },
      path: '/ws/a.png',
      title: 'a.png',
      viewerId: 'image',
      mediaUrl: 'http://host.test/sidebar/file?a.png',
      ...overrides,
    } as FileViewerProps))
  })
  const stage = container.querySelector('[data-tool]')
  if (!(stage instanceof HTMLElement))
    throw new TypeError('stage not rendered')
  stage.getBoundingClientRect = () => ({
    ...STAGE,
    toJSON: () => STAGE,
  }) as DOMRect
  return { container, stage }
}

async function decode(container: HTMLElement, width: number, height: number): Promise<HTMLImageElement> {
  const img = container.querySelector('img')
  if (!(img instanceof HTMLImageElement))
    throw new TypeError('image not rendered')
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: width })
  Object.defineProperty(img, 'naturalHeight', { configurable: true, value: height })
  await act(async () => { img.dispatchEvent(new Event('load')) })
  return img
}

function pointer(stage: HTMLElement, type: string, clientX: number, clientY: number, button = 0): void {
  stage.dispatchEvent(new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
    button,
  }))
}

function contextMenu(stage: HTMLElement): boolean {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
  stage.dispatchEvent(event)
  return event.defaultPrevented
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = container.querySelector(`button[aria-label="${label}"]`)
  if (!(found instanceof HTMLButtonElement))
    throw new TypeError(`button "${label}" missing`)
  return found
}

function chooseZoomPreset(container: HTMLElement, label: string): void {
  act(() => { button(container, 'Zoom level').click() })
  const items = Array.from(document.body.querySelectorAll('[role="menuitem"]'))
  const item = items.find(node => node.textContent?.trim() === label)
  if (!(item instanceof HTMLElement))
    throw new TypeError(`zoom menu item "${label}" missing`)
  act(() => { item.click() })
}

describe('image viewer', () => {
  it('fits a decoded image and centers it', async () => {
    const { container, stage } = mount()
    const img = await decode(container, 100, 50)
    expect(img.parentElement?.style.transform).toBe('translate(150px, 125px) scale(1)')
    expect(img.style.imageRendering).toBe('pixelated')
    expect(button(container, 'Zoom level').textContent).toBe('100%')
    expect(container.querySelector('button[aria-label="Fit to window"]')).toBeNull()
    expect(button(container, 'Zoom in').getAttribute('title')).toBeNull()
    expect(stage.querySelector('img')).toBe(img)
  })

  it('zooms continuously around the cursor, offers zoom presets up to 3200%, and fits from the menu', async () => {
    const { container, stage } = mount()
    const img = await decode(container, 100, 50)
    act(() => {
      stage.dispatchEvent(new WheelEvent('wheel', {
        deltaY: -300,
        clientX: 200,
        clientY: 150,
        bubbles: true,
        cancelable: true,
      }))
    })
    const transform = img.parentElement?.style.transform ?? ''
    const scale = Number(/scale\(([\d.]+)\)/u.exec(transform)?.[1])
    expect(scale).toBeGreaterThan(1)
    expect(img.style.imageRendering).toBe('pixelated')

    // Menu includes Fit to window and presets through 1600% / 3200%, without a duplicate Actual pixels item.
    act(() => { button(container, 'Zoom level').click() })
    const menuLabels = Array.from(document.body.querySelectorAll('[role="menuitem"]')).map(el => el.textContent?.trim())
    expect(menuLabels).toEqual([
'Fit to window',
'25%',
'50%',
'100%',
'200%',
'400%',
'800%',
'1600%',
'3200%',
])
    act(() => { button(container, 'Zoom level').click() })

    chooseZoomPreset(container, '3200%')
    expect(button(container, 'Zoom level').textContent).toBe('3200%')
    chooseZoomPreset(container, 'Fit to window')
    expect(button(container, 'Zoom level').textContent).toBe('100%')
  })

  it('shows the pixel grid only above 800% and aligns the checkerboard N×N to pixel cells', async () => {
    const { container } = mount()
    await decode(container, 20, 20)
    expect(container.querySelector('[data-image-grid]')).toBeNull()
    const frame = container.querySelector('[data-image-frame]') as HTMLElement | null
    expect(frame?.style.backgroundSize).toBe('')
    for (let i = 0; i < 9; i++) {
      act(() => { button(container, 'Zoom in').click() })
    }
    expect(container.querySelector('[data-image-grid]')).toBeNull()
    act(() => { button(container, 'Zoom in').click() })
    expect(container.querySelector('[data-image-grid]')).not.toBeNull()
    expect(frame?.style.backgroundSize).not.toBe('')
  })

  it('pans on left drag and middle drag', async () => {
    const { container, stage } = mount()
    const img = await decode(container, 1000, 1000)
    chooseZoomPreset(container, '100%')
    const before = img.parentElement?.style.transform
    act(() => {
      pointer(stage, 'pointerdown', 100, 100, 0)
      pointer(stage, 'pointermove', 140, 130, 0)
      pointer(stage, 'pointerup', 140, 130, 0)
    })
    expect(img.parentElement?.style.transform).not.toBe(before)

    const afterLeft = img.parentElement?.style.transform
    act(() => {
      pointer(stage, 'pointerdown', 140, 130, 1)
      pointer(stage, 'pointermove', 180, 160, 1)
      pointer(stage, 'pointerup', 180, 160, 1)
    })
    expect(img.parentElement?.style.transform).not.toBe(afterLeft)
  })

  it('opens the host image menu on right click, and suppresses it after a right-drag pan', async () => {
    const open = vi.fn()
    const close = vi.fn()
    const ctx = {
      get: (id: string) => (id === 'contextMenus'
        ? { open, close }
        : undefined),
    }
    const { container, stage } = mount({ ctx: ctx as never })
    const img = await decode(container, 1000, 1000)
    chooseZoomPreset(container, '100%')

    // Plain right click -> host menu opens, view stays untouched.
    const before = img.parentElement?.style.transform
    act(() => {
      pointer(stage, 'pointerdown', 100, 100, 2)
      pointer(stage, 'pointerup', 100, 100, 2)
    })
    expect(contextMenu(stage)).toBe(true)
    expect(open).toHaveBeenCalledTimes(1)
    expect(open.mock.calls[0]?.[0]).toMatchObject({
      kind: 'image',
      value: {
        sessionId: 's1',
        path: '/ws/a.png',
        name: 'a.png',
        mediaType: 'image/png',
      },
    })
    expect(img.parentElement?.style.transform).toBe(before)

    // Right drag beyond threshold -> pans, closes open menu, suppresses contextmenu.
    act(() => {
      pointer(stage, 'pointerdown', 100, 100, 2)
      pointer(stage, 'pointermove', 130, 120, 2)
      pointer(stage, 'pointerup', 130, 120, 2)
    })
    expect(close).toHaveBeenCalledTimes(1)
    expect(img.parentElement?.style.transform).not.toBe(before)
    expect(contextMenu(stage)).toBe(true)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('shows a download fallback when loading fails or mediaUrl is missing', async () => {
    const { container } = mount()
    const img = container.querySelector('img')!
    await act(async () => { img.dispatchEvent(new Event('error')) })
    expect(container.textContent).toContain('Unable to load image')
    expect(container.querySelector('a')?.getAttribute('href')).toBe('download://a.png')

    const missing = mount({ mediaUrl: undefined })
    expect(missing.container.textContent).toContain('Unable to load image')
  })

  it('keeps the pixel info pill with placeholders and responsive toolbar layout when loading fails', async () => {
    let resizeCallback: (() => void) | undefined
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) {
        resizeCallback = callback
      }

      observe(): void {}
      disconnect(): void {}
    })

    const store = makeStore(true)
    const { container } = mount({ store: store as never })
    const toolbar = container.querySelector('[data-measure-tools="true"]') as HTMLElement
    const infoPill = container.querySelector('[data-image-info]') as HTMLElement
    const zoomPill = button(container, 'Zoom level').parentElement as HTMLElement
    const toolsPill = button(container, 'Pan').closest('[class]')?.parentElement as HTMLElement

    // Before load: info pill stays rendered in disabled placeholder state.
    expect(infoPill).not.toBeNull()
    expect(infoPill.dataset.disabled).toBe('true')
    expect(infoPill.textContent).toContain('— × — px')
    expect(container.querySelector('[data-image-coord]')?.textContent).toBe('—, —')

    // After load error: info pill remains visible with placeholders, and layout still reacts to width.
    const img = container.querySelector('img')!
    await act(async () => { img.dispatchEvent(new Event('error')) })
    expect(container.querySelector('[data-image-info]')?.getAttribute('data-disabled')).toBe('true')
    expect(container.querySelector('[data-image-info]')?.textContent).toContain('— × — px')
    expect(container.querySelector('[data-image-coord]')?.textContent).toBe('—, —')

    let toolbarWidth = 600
    Object.defineProperty(toolbar, 'clientWidth', {
configurable: true,
get: () => toolbarWidth,
})
    Object.defineProperty(infoPill, 'offsetWidth', {
configurable: true,
get: () => 130,
})
    Object.defineProperty(zoomPill, 'offsetWidth', {
configurable: true,
get: () => 110,
})
    Object.defineProperty(toolsPill, 'offsetWidth', {
configurable: true,
get: () => 200,
})

    act(() => { resizeCallback?.() })
    expect(toolbar.dataset.layout).toBe('centered')

    toolbarWidth = 500
    act(() => { resizeCallback?.() })
    expect(toolbar.dataset.layout).toBe('pinned-right')

    toolbarWidth = 420
    act(() => { resizeCallback?.() })
    expect(toolbar.dataset.layout).toBe('stacked')
  })

  it('hides measurement tools and pixel info when the setting is off, and defaults to single-axis when on', async () => {
    const store = makeStore(false)
    const { container, stage } = mount({ store: store as never })
    await decode(container, 100, 50)
    expect(container.querySelector('button[aria-label="Single-axis distance"]')).toBeNull()
    expect(container.querySelector('[data-image-info]')).toBeNull()
    expect(stage.dataset.tool).toBe('pan')

    // Flipping the setting on updates the open viewer immediately.
    await act(async () => { store.setEnabled(true) })
    expect(stage.dataset.tool).toBe('axis')
    expect(button(container, 'Single-axis distance').getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector('[data-image-info]')?.textContent).toContain('100 × 50 px')
    expect(container.querySelector('[data-image-coord]')?.textContent).toBe('—, —')
  })

  it('measures single-axis and two-axis distances, updates hover coordinates, and ignores blank margin starts', async () => {
    const store = makeStore(true)
    const { container, stage } = mount({ store: store as never })
    // 100×50 at 100% centered in 400×300 -> image spans x: 150..250, y: 125..175.
    await decode(container, 100, 50)

    // Hover inside the image -> info pill reports pixel coordinate; leaving keeps the fixed placeholder.
    act(() => { pointer(stage, 'pointermove', 155, 130, 0) })
    expect(container.querySelector('[data-image-coord]')?.textContent).toBe('5, 5')
    act(() => { pointer(stage, 'pointermove', 10, 10, 0) })
    expect(container.querySelector('[data-image-coord]')?.textContent).toBe('—, —')

    // Starting on the blank margin outside the image creates no measurement.
    act(() => {
      pointer(stage, 'pointerdown', 10, 10, 0)
      pointer(stage, 'pointermove', 50, 10, 0)
      pointer(stage, 'pointerup', 50, 10, 0)
    })
    expect(container.querySelector('svg[aria-hidden="true"] line')).toBeNull()

    // Single-axis (default): mostly horizontal drag locks y to start row -> 20 px.
    act(() => {
      pointer(stage, 'pointerdown', 160, 135, 0)
      pointer(stage, 'pointermove', 180, 141, 0)
      pointer(stage, 'pointerup', 180, 141, 0)
    })
    expect(container.textContent).toContain('20 px')
    expect(container.textContent).toContain('(10,10)')
    expect(container.textContent).toContain('(29,10)')

    // Switch to two-axis distance: 3-4-5 diagonal -> 5 px.
    act(() => { button(container, 'Two-axis distance').click() })
    expect(button(container, 'Two-axis distance').getAttribute('aria-pressed')).toBe('true')
    act(() => {
      pointer(stage, 'pointerdown', 150, 125, 0)
      pointer(stage, 'pointermove', 153, 129, 0)
      pointer(stage, 'pointerup', 153, 129, 0)
    })
    expect(container.textContent).toContain('5 px')
  })

  it('erases one measurement on click and clears remaining measurements with Clear', async () => {
    const store = makeStore(true)
    const { container, stage } = mount({ store: store as never })
    await decode(container, 100, 50)

    // Draw two horizontal lines: y=135 (20 px) and y=160 (30 px).
    act(() => {
      pointer(stage, 'pointerdown', 160, 135, 0)
      pointer(stage, 'pointermove', 180, 135, 0)
      pointer(stage, 'pointerup', 180, 135, 0)
      pointer(stage, 'pointerdown', 160, 160, 0)
      pointer(stage, 'pointermove', 190, 160, 0)
      pointer(stage, 'pointerup', 190, 160, 0)
    })
    expect(container.textContent).toContain('20 px')
    expect(container.textContent).toContain('30 px')

    // Hover and erase only the first line.
    act(() => { button(container, 'Delete measurement').click() })
    act(() => { pointer(stage, 'pointermove', 170, 136, 0) })
    expect(stage.dataset.eraseHover).toBe('true')
    act(() => { pointer(stage, 'pointerdown', 170, 136, 0) })
    expect(container.textContent).not.toContain('20 px')
    expect(container.textContent).toContain('30 px')

    // Clear removes the remaining line and disables the button.
    const clearBtn = button(container, 'Clear measurements')
    expect(clearBtn.disabled).toBe(false)
    act(() => { clearBtn.click() })
    expect(container.textContent).not.toContain('30 px')
    expect(clearBtn.disabled).toBe(true)
  })

  it('temporarily borrows Pan selection on right-drag and auto-scrolls near stage edges while measuring', async () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frames.push(cb)
      return frames.length
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())

    const store = makeStore(true)
    const { container, stage } = mount({ store: store as never })
    const img = await decode(container, 1000, 1000)
    chooseZoomPreset(container, '100%')

    // Right-drag temporarily highlights Pan and unpresses Single-axis.
    act(() => {
      pointer(stage, 'pointerdown', 200, 150, 2)
      pointer(stage, 'pointermove', 230, 150, 2)
    })
    expect(button(container, 'Pan').getAttribute('aria-pressed')).toBe('true')
    expect(button(container, 'Single-axis distance').getAttribute('aria-pressed')).toBe('false')
    act(() => { pointer(stage, 'pointerup', 230, 150, 2) })
    expect(button(container, 'Single-axis distance').getAttribute('aria-pressed')).toBe('true')

    // Dragging near the right edge schedules auto-scroll and shifts the canvas.
    const before = img.parentElement?.style.transform
    act(() => {
      pointer(stage, 'pointerdown', 200, 150, 0)
      pointer(stage, 'pointermove', 395, 150, 0)
    })
    expect(frames.length).toBeGreaterThan(0)
    act(() => { frames.shift()?.(16) })
    expect(img.parentElement?.style.transform).not.toBe(before)
    act(() => { pointer(stage, 'pointerup', 395, 150, 0) })
  })

  it('edits an existing line by dragging its endpoint dot along the original direction, and moves any line with the Select tool', async () => {
    const store = makeStore(true)
    const { container, stage } = mount({ store: store as never })
    // 100×50 centered in 400×300 -> image spans x: 150..250, y: 125..175.
    await decode(container, 100, 50)

    // Draw a 20 px horizontal line from (160, 135) to (180, 135).
    act(() => {
      pointer(stage, 'pointerdown', 160, 135, 0)
      pointer(stage, 'pointermove', 180, 135, 0)
      pointer(stage, 'pointerup', 180, 135, 0)
    })
    expect(container.querySelectorAll('circle[data-handle]').length).toBe(2)
    expect(container.textContent).toContain('20 px')

    // Drag the right endpoint dot (180, 135) to (195, 170): vertical drift is
    // ignored so it stays horizontal and lengthens to 35 px.
    act(() => {
      pointer(stage, 'pointerdown', 180, 135, 0)
      pointer(stage, 'pointermove', 195, 170, 0)
      pointer(stage, 'pointerup', 195, 170, 0)
    })
    expect(container.textContent).toContain('35 px')
    expect(container.textContent).toContain('(10,10)')
    expect(container.textContent).toContain('(44,10)')

    // Switch to Select tool and drag the line body downward by +15 px.
    act(() => { button(container, 'Select').click() })
    expect(button(container, 'Select').getAttribute('aria-pressed')).toBe('true')
    act(() => {
      pointer(stage, 'pointerdown', 175, 135, 0)
      pointer(stage, 'pointermove', 175, 150, 0)
      pointer(stage, 'pointerup', 175, 150, 0)
    })
    expect(container.textContent).toContain('35 px')
    expect(container.textContent).toContain('(10,25)')
    expect(container.textContent).toContain('(44,25)')
  })

  it('draws a rectangle measurement with width/height and corner pixels, and supports resize, move, and erase', async () => {
    const store = makeStore(true)
    const { container, stage } = mount({ store: store as never })
    // 100×50 image fits at scale 1, centered at (150, 125).
    await decode(container, 100, 50)

    act(() => { button(container, 'Rectangle measure').click() })
    expect(button(container, 'Rectangle measure').getAttribute('aria-pressed')).toBe('true')

    // Zero-height drag is ignored (no degenerate rectangle committed).
    act(() => {
      pointer(stage, 'pointerdown', 160, 135, 0)
      pointer(stage, 'pointermove', 180, 135, 0)
      pointer(stage, 'pointerup', 180, 135, 0)
    })
    expect(stage.querySelectorAll('rect').length).toBe(0)

    // Drag a 20×10 rectangle from image (10,10) to (30,20) -> stage (160,135) to (180,145).
    act(() => {
      pointer(stage, 'pointerdown', 160, 135, 0)
      pointer(stage, 'pointermove', 180, 145, 0)
      pointer(stage, 'pointerup', 180, 145, 0)
    })
    expect(stage.querySelectorAll('rect').length).toBe(1)
    expect(stage.querySelectorAll('circle[data-handle]').length).toBe(4)
    expect(container.textContent).toContain('20 px')
    expect(container.textContent).toContain('10 px')
    expect(container.textContent).toContain('(10,10)')
    expect(container.textContent).toContain('(29,19)')
    expect(container.textContent).not.toContain('px²')

    // Drag the bottom-right corner handle (180,145) to (190,160) -> becomes 30×25
    // spanning stage (160,135)..(190,160).
    act(() => {
      pointer(stage, 'pointerdown', 180, 145, 0)
      pointer(stage, 'pointermove', 190, 160, 0)
      pointer(stage, 'pointerup', 190, 160, 0)
    })
    expect(container.textContent).toContain('30 px')
    expect(container.textContent).toContain('25 px')
    expect(container.textContent).toContain('(10,10)')
    expect(container.textContent).toContain('(39,34)')

    // Switch to Select: hovering inside highlights the border; leaving restores it.
    act(() => { button(container, 'Select').click() })
    act(() => { pointer(stage, 'pointermove', 175, 148, 0) })
    const rectGroup = stage.querySelector('rect')?.parentElement
    expect(rectGroup?.getAttribute('stroke-width')).toBe('5')
    act(() => { pointer(stage, 'pointermove', 10, 10, 0) })
    expect(rectGroup?.getAttribute('stroke-width')).toBeNull()

    // Drag from the rectangle INTERIOR (175,148, > 10 px from every border) by (+5, +10).
    act(() => {
      pointer(stage, 'pointerdown', 175, 148, 0)
      pointer(stage, 'pointermove', 180, 158, 0)
      pointer(stage, 'pointerup', 180, 158, 0)
    })
    // Moving outside after release clears the thick highlight.
    act(() => { pointer(stage, 'pointermove', 10, 10, 0) })
    expect(stage.querySelector('rect')?.parentElement?.getAttribute('stroke-width')).toBeNull()
    expect(container.textContent).toContain('30 px')
    expect(container.textContent).toContain('25 px')
    expect(container.textContent).toContain('(15,20)')
    expect(container.textContent).toContain('(44,44)')

    // Switch to Erase and click inside the moved rectangle interior (180,158) to delete it.
    act(() => { button(container, 'Delete measurement').click() })
    act(() => {
      pointer(stage, 'pointerdown', 180, 158, 0)
    })
    expect(stage.querySelectorAll('rect').length).toBe(0)
  })
})
