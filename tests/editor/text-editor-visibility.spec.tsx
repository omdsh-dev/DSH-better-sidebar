import type { Root } from 'react-dom/client'
import type { FileViewerProps } from '../../src/client/service.ts'
import type { Context } from '../../src/shared/context-types.ts'
import { EditorView } from '@codemirror/view'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TextEditor } from '../../src/client/editor/text-editor.tsx'
import { createSidebarStore } from '../../src/client/shell/state.ts'
import { setupReactAct } from '../test-utils.ts'
/**
 * The native right sidebar parks mounted tabs. A CodeMirror view opened while
 * its host is hidden must request a fresh measure when the host is revealed;
 * otherwise the gutter can remain while the virtualized document is blank.
 */
// @vitest-environment jsdom
import '../browser-globals.ts'

setupReactAct()

const CTX = {} as Context
const instances: FakeResizeObserver[] = []
const intersectionInstances: FakeIntersectionObserver[] = []
const OriginalResizeObserver = globalThis.ResizeObserver
const OriginalIntersectionObserver = globalThis.IntersectionObserver

class FakeResizeObserver {
  readonly targets: Element[] = []
  disconnected = false
  constructor(private readonly callback: ResizeObserverCallback) {
    instances.push(this)
  }

  observe(target: Element): void {
    this.targets.push(target)
  }

  unobserve(target: Element): void {
    const index = this.targets.indexOf(target)
    if (index >= 0)
      this.targets.splice(index, 1)
  }

  disconnect(): void {
    this.disconnected = true
    this.targets.length = 0
  }

  trigger(): void {
    this.callback([], this as unknown as ResizeObserver)
  }
}

/** The reveal signal the retainTab path produces: a MOVED body, same box. */
class FakeIntersectionObserver {
  readonly targets: Element[] = []
  disconnected = false
  constructor(private readonly callback: IntersectionObserverCallback) {
    intersectionInstances.push(this)
  }

  observe(target: Element): void {
    this.targets.push(target)
  }

  unobserve(target: Element): void {
    const index = this.targets.indexOf(target)
    if (index >= 0)
      this.targets.splice(index, 1)
  }

  disconnect(): void {
    this.disconnected = true
    this.targets.length = 0
  }

  takeRecords(): IntersectionObserverEntry[] {
    return []
  }

  trigger(isIntersecting: boolean): void {
    const entry = { isIntersecting, target: this.targets[0] } as unknown as IntersectionObserverEntry
    this.callback([entry], this as unknown as IntersectionObserver)
  }
}

function props(store: ReturnType<typeof createSidebarStore>): FileViewerProps {
  return {
    ctx: CTX,
    store,
    scope: { sessionId: 's1', cwd: '/workspace' },
    path: '/workspace/run_viewer/web/src/pages/Trajectory.tsx',
    title: 'Trajectory.tsx',
    viewerId: 'code',
    content: '/** editor visibility regression */\nexport function Trajectory() {\n  return null\n}\n',
    toolbar: 'host',
  }
}

describe('textEditor visibility recovery', () => {
  let root: Root | undefined
  let container: HTMLDivElement | undefined

  beforeEach(() => {
    instances.length = 0
    intersectionInstances.length = 0
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver
    globalThis.IntersectionObserver = FakeIntersectionObserver as unknown as typeof IntersectionObserver
  })

  afterEach(() => {
    act(() => { root?.unmount() })
    container?.remove()
    root = undefined
    container = undefined
    instances.length = 0
    intersectionInstances.length = 0
    if (OriginalResizeObserver === undefined) {
      Reflect.deleteProperty(globalThis, 'ResizeObserver')
    }
    else {
      globalThis.ResizeObserver = OriginalResizeObserver
    }
    if (OriginalIntersectionObserver === undefined) {
      Reflect.deleteProperty(globalThis, 'IntersectionObserver')
    }
    else {
      globalThis.IntersectionObserver = OriginalIntersectionObserver
    }
    vi.restoreAllMocks()
  })

  it('observes the CodeMirror host and requests a measure after reveal', () => {
    const store = createSidebarStore()
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    act(() => { root!.render(createElement(TextEditor, props(store))) })

    const host = container.querySelector('[class*="editorCm"]')
    expect(host).toBeInstanceOf(HTMLDivElement)
    const editorHost = host as HTMLDivElement
    Object.defineProperties(editorHost, {
      offsetWidth: { configurable: true, value: 480 },
      offsetHeight: { configurable: true, value: 640 },
    })
    const observer = instances.find(candidate => candidate.targets.includes(editorHost))
    expect(observer).toBeDefined()

    const requestMeasure = vi.spyOn(EditorView.prototype, 'requestMeasure')
    observer!.trigger()
    expect(requestMeasure).toHaveBeenCalled()
  })

  it('requests a measure when the host is moved back into view (no box change)', () => {
    // The host's retainTab path parks a tab body by MOVING it into a hidden
    // seat: the border box never changes, so a ResizeObserver cannot see the
    // reveal — the IntersectionObserver must.
    const store = createSidebarStore()
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    act(() => { root!.render(createElement(TextEditor, props(store))) })
    const editorHost = container.querySelector('[class*="editorCm"]') as HTMLDivElement
    Object.defineProperties(editorHost, {
      offsetWidth: { configurable: true, value: 480 },
      offsetHeight: { configurable: true, value: 640 },
    })
    const intersection = intersectionInstances.find(candidate => candidate.targets.includes(editorHost))
    expect(intersection).toBeDefined()

    const requestMeasure = vi.spyOn(EditorView.prototype, 'requestMeasure')
    intersection!.trigger(true)
    expect(requestMeasure).toHaveBeenCalled()
    // A non-intersecting report must NOT spend a measure (every scroll event in
    // the pane would otherwise queue one).
    requestMeasure.mockClear()
    intersection!.trigger(false)
    expect(requestMeasure).not.toHaveBeenCalled()
  })

  it('restores the edit scroll position after the tab body is disturbed', () => {
    // A save re-seats the tab body (dirty chip, change gutter) and a scroller
    // that was detached comes back at scrollTop 0 — the position must survive.
    const store = createSidebarStore()
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    act(() => { root!.render(createElement(TextEditor, props(store))) })
    const editorHost = container.querySelector('[class*="editorCm"]') as HTMLDivElement
    Object.defineProperties(editorHost, {
      offsetWidth: { configurable: true, value: 480 },
      offsetHeight: { configurable: true, value: 640 },
    })
    const scroller = container.querySelector('.cm-scroller') as HTMLElement
    expect(scroller).not.toBeNull()
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, value: 4000 },
      clientHeight: { configurable: true, value: 640 },
    })
    // The user scrolls; the listener records the position.
    scroller.scrollTop = 900
    act(() => { scroller.dispatchEvent(new Event('scroll')) })

    // The tab body is disturbed and the browser clamps the scroller to the top.
    scroller.scrollTop = 0
    const observer = instances.find(candidate => candidate.targets.includes(editorHost))
    act(() => { observer!.trigger() })

    expect(scroller.scrollTop).toBe(900)
  })

  it('disconnects the observer when the editor unmounts', () => {
    const store = createSidebarStore()
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    act(() => { root!.render(createElement(TextEditor, props(store))) })
    const host = container.querySelector('[class*="editorCm"]') as HTMLDivElement
    const observer = instances.find(candidate => candidate.targets.includes(host))
    expect(observer).toBeDefined()

    act(() => { root!.unmount() })
    expect(observer!.disconnected).toBe(true)
  })

  it('stops measuring a parked editor and resumes its existing unsaved document when revealed', () => {
    const editorProps = props(createSidebarStore())
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    const render = (visible: boolean): void => {
      act(() => { root!.render(createElement(TextEditor, { ...editorProps, visible })) })
    }
    render(true)

    const host = container.querySelector('[class*="editorCm"]') as HTMLDivElement
    const view = EditorView.findFromDOM(host.querySelector('.cm-editor') as HTMLElement)!
    const readWidth = vi.fn(() => 480)
    Object.defineProperties(host, {
      offsetWidth: { configurable: true, get: readWidth },
      offsetHeight: { configurable: true, value: 640 },
    })
    const resize = instances.find(candidate => candidate.targets.includes(host))!
    const intersection = intersectionInstances.find(candidate => candidate.targets.includes(host))!
    act(() => {
      view.dispatch({
        changes: { from: 0, insert: '// unsaved\n' },
      })
    })

    render(false)
    readWidth.mockClear()
    window.dispatchEvent(new Event('resize'))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(readWidth).not.toHaveBeenCalled()
    expect(resize.disconnected).toBe(true)
    expect(intersection.disconnected).toBe(true)

    const requestMeasure = vi.spyOn(view, 'requestMeasure')
    render(true)
    expect(requestMeasure).toHaveBeenCalled()
    expect(instances.filter(candidate => candidate.targets.includes(host))).toHaveLength(1)
    expect(EditorView.findFromDOM(host.querySelector('.cm-editor') as HTMLElement)).toBe(view)
    expect(view.state.doc.toString()).toContain('// unsaved')
  })
})
