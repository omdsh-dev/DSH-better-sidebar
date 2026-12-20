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

describe('image viewer', () => {
  it('fits a decoded image and centers it', async () => {
    const { container, stage } = mount()
    const img = await decode(container, 100, 50)
    expect(img.parentElement?.style.transform).toBe('translate(150px, 125px) scale(1)')
    expect(img.style.imageRendering).toBe('pixelated')
    expect(button(container, 'Actual pixels (100%)').textContent).toBe('100%')
    expect(stage.querySelector('img')).toBe(img)
  })

  it('zooms continuously around the cursor and keeps nearest-neighbour rendering', async () => {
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
    act(() => { button(container, 'Fit to window').click() })
    expect(button(container, 'Actual pixels (100%)').textContent).toBe('100%')
  })

  it('shows the pixel grid from 600% up and aligns the checkerboard to pixel cells', async () => {
    const { container } = mount()
    await decode(container, 20, 20)
    expect(container.querySelector('[data-image-grid]')).toBeNull()
    const frame = container.querySelector('[data-image-frame]') as HTMLElement | null
    expect(frame?.style.backgroundSize).toBe('')
    for (let i = 0; i < 9; i++) {
      act(() => { button(container, 'Zoom in').click() })
    }
    const grid = container.querySelector('[data-image-grid]') as HTMLElement | null
    expect(grid).not.toBeNull()
    expect(frame?.style.backgroundSize).not.toBe('')
  })

  it('pans on left drag and middle drag', async () => {
    const { container, stage } = mount()
    const img = await decode(container, 1000, 1000)
    act(() => { button(container, 'Actual pixels (100%)').click() })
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
    act(() => { button(container, 'Actual pixels (100%)').click() })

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
})
