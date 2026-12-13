/**
 * Reader text size — one zoom step for the whole viewer.
 *
 * The contract this spec pins down:
 *  - the viewer root carries `--editor-font-size`, and the code surface and the
 *    rendered preview both read it, so one setting scales both panes;
 *  - Ctrl+Shift+wheel steps the size by one pixel, clamped to 11–28, and the
 *    size is persisted (a pane that forgets on tab switch is useless);
 *  - a plain wheel keeps scrolling — the zoom gesture must not eat ordinary
 *    scrolling;
 *  - the transient badge reports the new size and then leaves;
 *  - a stored value that is garbage falls back to the default instead of
 *    rendering a broken size.
 */
// @vitest-environment jsdom
import './browser-globals.ts'
import { act } from 'react-dom/test-utils'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Context } from '../src/context-types.ts'
import { clampEditorFont, EDITOR_FONT_DEFAULT, EDITOR_FONT_MAX, EDITOR_FONT_MIN, TextEditor } from '../src/client/TextEditor.tsx'
import { createSidebarStore } from '../src/client/state.ts'
import type { FileViewerProps } from '../src/client/service.ts'
import { setupReactAct } from './test-utils.ts'

setupReactAct()

const CTX = {} as Context
const DOCUMENT = '# 标题\n\n正文一行\n\n- 项目\n'
const STORAGE_KEY = 'dsh-better-sidebar:editor-font'

describe('editor font zoom', () => {
  let root: Root | undefined
  let container: HTMLDivElement | undefined

  beforeEach(() => {
    localStorage.clear()
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => { root?.unmount() })
    container?.remove()
    root = undefined
    container = undefined
  })

  const mount = (overrides: Partial<FileViewerProps> = {}): HTMLElement => {
    const props: FileViewerProps = {
      ctx: CTX,
      store: createSidebarStore(),
      scope: { sessionId: 'font-zoom', cwd: '/workspace' },
      path: '/workspace/notes/paper.md',
      title: 'paper.md',
      viewerId: 'markdown',
      content: DOCUMENT,
      ...overrides,
    }
    act(() => { root!.render(createElement(TextEditor, props)) })
    return container!.querySelector<HTMLElement>('[class*="editor"]')!
  }

  /** The viewer root is the only element carrying the property. */
  const viewerRoot = (): HTMLElement => {
    const element = [...container!.querySelectorAll<HTMLElement>('div')]
      .find(candidate => candidate.style.getPropertyValue('--editor-font-size') !== '')
    expect(element).toBeDefined()
    return element!
  }

  const size = (): string => viewerRoot().style.getPropertyValue('--editor-font-size')

  const wheel = (init: WheelEventInit): void => {
    act(() => {
      viewerRoot().dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init }))
    })
  }

  it('starts at 13px and puts the property on the viewer root', () => {
    mount()
    expect(size()).toBe(`${EDITOR_FONT_DEFAULT}px`)
  })

  it('steps one pixel per Ctrl+Shift+wheel and persists the size', () => {
    mount()
    wheel({ ctrlKey: true, shiftKey: true, deltaY: -120 })
    expect(size()).toBe('14px')
    expect(localStorage.getItem(STORAGE_KEY)).toBe('14')

    wheel({ ctrlKey: true, shiftKey: true, deltaY: -120 })
    expect(size()).toBe('15px')

    wheel({ ctrlKey: true, shiftKey: true, deltaY: 120 })
    expect(size()).toBe('14px')
    expect(localStorage.getItem(STORAGE_KEY)).toBe('14')
  })

  it('shows the new size for a moment and then drops the badge', async () => {
    mount()
    expect(container!.querySelector('[class*="editorFontBadge"]')).toBeNull()
    wheel({ ctrlKey: true, shiftKey: true, deltaY: -120 })
    const badge = container!.querySelector('[class*="editorFontBadge"]')
    expect(badge?.textContent).toBe('14px')
    // FONT_HINT_MS is 1200ms; wait past it.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 1400)) })
    expect(container!.querySelector('[class*="editorFontBadge"]')).toBeNull()
  })

  it('leaves unmodified wheels alone so the pane still scrolls', () => {
    mount()
    wheel({ deltaY: -120 })
    wheel({ ctrlKey: true, deltaY: -120 })
    wheel({ shiftKey: true, deltaY: -120 })
    expect(size()).toBe(`${EDITOR_FONT_DEFAULT}px`)
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('clamps at both ends', () => {
    mount()
    for (let step = 0; step < 40; step += 1) wheel({ ctrlKey: true, shiftKey: true, deltaY: -120 })
    expect(size()).toBe(`${EDITOR_FONT_MAX}px`)
    for (let step = 0; step < 60; step += 1) wheel({ ctrlKey: true, shiftKey: true, deltaY: 120 })
    expect(size()).toBe(`${EDITOR_FONT_MIN}px`)
  })

  it('restores the stored size on mount', () => {
    localStorage.setItem(STORAGE_KEY, '20')
    mount()
    expect(size()).toBe('20px')
  })

  it('ignores an unreadable stored value', () => {
    localStorage.setItem(STORAGE_KEY, 'huge')
    mount()
    expect(size()).toBe(`${EDITOR_FONT_DEFAULT}px`)
  })

  it('clamps programmatic requests into the band', () => {
    expect(clampEditorFont(Number.NaN)).toBe(EDITOR_FONT_DEFAULT)
    expect(clampEditorFont(1)).toBe(EDITOR_FONT_MIN)
    expect(clampEditorFont(99)).toBe(EDITOR_FONT_MAX)
    expect(clampEditorFont(17.4)).toBe(17)
  })
})
