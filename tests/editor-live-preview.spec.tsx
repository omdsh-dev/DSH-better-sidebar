/**
 * Markdown live preview — the single-pane "render where you write" surface.
 *
 * The contract this spec pins down:
 *  - an editable markdown document opens in `live` mode, so the source and the
 *    rendered result never need a mode switch (Typora / Obsidian Live Preview);
 *  - the layer is a CodeMirror StateField (tables are BLOCK widgets, which a
 *    ViewPlugin may not produce), it renders headings, emphasis, bullets and a
 *    GFM table, and the caret's own line keeps its Markdown source;
 *  - a rendered table turns back into source on mousedown (the widget moves the
 *    caret onto the block), which is the only way back to editing a table;
 *  - the mode strip offers 预览 / 实时 / 源码 for markdown and only 预览 / 编辑
 *    for every other previewable viewer; "源码" removes the layer without
 *    losing the document.
 */
// @vitest-environment jsdom
import './browser-globals.ts'
import { act } from 'react-dom/test-utils'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EditorView } from '@codemirror/view'
import type { Context } from '../src/context-types.ts'
import { TextEditor } from '../src/client/TextEditor.tsx'
import { createSidebarStore } from '../src/client/state.ts'
import type { FileViewerProps } from '../src/client/service.ts'
import { setupReactAct } from './test-utils.ts'

setupReactAct()

const CTX = {} as Context

/** One document that exercises every decoration the layer builds. */
const DOCUMENT = [
  '# 标题一',
  '',
  '正文 **粗体** 与 *斜体*。',
  '',
  '| 列 A | 列 B |',
  '| --- | --- |',
  '| 1 | 2 |',
  '',
  '- 项目一',
  '- 项目二',
  '',
  '## 标题二',
  '',
].join('\n')

/** Offset of the first character after `needle` (the caret lands in it). */
const at = (needle: string): number => {
  const index = DOCUMENT.indexOf(needle)
  if (index < 0) throw new Error(`missing fixture text: ${needle}`)
  return index
}

/** A blank line to park the caret on: the caret's line always keeps its source
 *  (that is the editing affordance), and a blank line hides nothing. */
const PARK = DOCUMENT.indexOf('\n\n') + 1

/** Every element the live layer installs, by CSS-module suffix. */
const rendered = (container: HTMLElement, suffix: string): Element[] => [
  ...container.querySelectorAll(`[class*="${suffix}"]`),
]

/** The live layer decorates LINES for headings and the caret's own line. */
const lineWith = (container: HTMLElement, suffix: string): HTMLElement | undefined =>
  [...container.querySelectorAll<HTMLElement>('.cm-line')].find(line => (line.className ?? '').includes(suffix))

const tabs = (container: HTMLElement): HTMLButtonElement[] => [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')]

const CODE = 'export const answer = 42\n'

describe('markdown live preview', () => {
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

  const mount = (overrides: Partial<FileViewerProps> = {}): { host: HTMLElement; view: EditorView } => {
    const store = createSidebarStore()
    const props: FileViewerProps = {
      ctx: CTX,
      store,
      scope: { sessionId: 'live-preview', cwd: '/workspace' },
      path: '/workspace/notes/paper.md',
      title: 'paper.md',
      viewerId: 'markdown',
      content: DOCUMENT,
      ...overrides,
    }
    act(() => { root!.render(createElement(TextEditor, props)) })
    const host = container!.querySelector<HTMLElement>('[class*="editorCm"]')
    expect(host).toBeInstanceOf(HTMLElement)
    const content = host!.querySelector<HTMLElement>('.cm-content')
    expect(content).toBeInstanceOf(HTMLElement)
    const view = EditorView.findFromDOM(content!)
    expect(view).toBeInstanceOf(EditorView)
    return { host: host!, view: view! }
  }

  const caret = (view: EditorView, position: number): void => {
    act(() => { view.dispatch({ selection: { anchor: position } }) })
  }

  it('renders headings, emphasis, bullets and the table with no mode switch', () => {
    const { host, view } = mount()
    // The opening caret sits on line 1, and the caret's line always keeps its
    // source; park it at the end so the whole document renders.
    caret(view, PARK)

    const heading = lineWith(host, 'mdliveH1')
    expect(heading).toBeDefined()
    // The marker is replaced, not merely coloured: the line reads as text.
    expect(heading!.textContent?.trim()).toBe('标题一')

    expect(rendered(host, 'mdliveStrong').length).toBeGreaterThan(0)
    expect(rendered(host, 'mdliveBullet').length).toBe(2)
    expect(rendered(host, 'mdliveTableWrap').length).toBe(1)
    expect(host.querySelectorAll('table').length).toBe(1)
    expect(host.querySelector<HTMLTableElement>('table')!.rows.length).toBe(2)
    // The source markers survive in the document, only their rendering hides.
    expect(view.state.doc.toString()).toContain('| --- |')
  })

  it('keeps the Markdown source on the caret line and renders every other line', () => {
    const { host, view } = mount()
    caret(view, PARK)
    expect(lineWith(host, 'mdliveH1')!.textContent?.trim()).toBe('标题一')
    expect(lineWith(host, 'mdliveH2')!.textContent?.trim()).toBe('标题二')

    caret(view, at('# 标题一') + 2)

    // The caret's line shows its mark again (that is what "edit in place"
    // means: you type Markdown, you just do not stare at it).
    expect(lineWith(host, 'mdliveH1')!.textContent?.trim()).toBe('# 标题一')
    // Its neighbours keep rendering: the layer is per-line, not per-mode.
    expect(lineWith(host, 'mdliveH2')!.textContent?.trim()).toBe('标题二')
    expect(host.querySelectorAll('table').length).toBe(1)

    caret(view, PARK)
    expect(lineWith(host, 'mdliveH1')!.textContent?.trim()).toBe('标题一')
  })

  it('turns a rendered table back into source when clicked', () => {
    const { host, view } = mount()
    caret(view, PARK)
    const wrap = rendered(host, 'mdliveTableWrap')[0]
    expect(wrap).toBeDefined()

    // While rendered, the block widget REPLACES its source lines: the row of
    // dashes is nowhere in the DOM.
    const sourceRows = (): string[] => [...host.querySelectorAll<HTMLElement>('.cm-line')]
      .map(line => line.textContent ?? '')
      .filter(text => text.includes('| --- |'))
    expect(sourceRows()).toHaveLength(0)

    act(() => {
      wrap!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    })

    expect(host.querySelectorAll('table').length).toBe(0)
    expect(sourceRows()).toHaveLength(1)
  })

  it('offers 预览 / 实时 / 源码 for markdown and no live tab for other viewers', () => {
    mount()
    // The strip is the Tabs control; ids end in the mode value because they are
    // stable across locales (`:r0:preview`, `:r0:live`, `:r0:edit`).
    expect(tabs(container!).length).toBe(3)
    expect(tabs(container!).map(tab => tab.id.split(':').at(-1))).toEqual(['preview', 'live', 'edit'])

    act(() => { root!.unmount() })
    container!.remove()
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)

    // A code viewer has no rendered counterpart: no mode strip at all.
    mount({ viewerId: 'code', path: '/workspace/answer.ts', title: 'answer.ts', content: CODE })
    expect(tabs(container!).length).toBe(0)
    expect(rendered(container!, 'mdliveH1').length).toBe(0)
  })

  it('reports the live mode to the host toolbar (that is how EditorHost offers 实时)', () => {
    const reported: { mode: string; live?: boolean }[] = []
    let controls: { setMode: (mode: 'preview' | 'edit' | 'live') => void } | null = null
    mount({
      toolbar: 'host',
      onToolbarState: state => { reported.push({ mode: state.mode, live: state.live }) },
      onToolbarControls: value => { controls = value },
    })

    expect(reported.at(-1)).toEqual({ mode: 'live', live: true })
    expect(controls).not.toBeNull()

    act(() => { controls!.setMode('edit') })
    expect(reported.at(-1)).toEqual({ mode: 'edit', live: true })
  })

  it('never claims a live mode for a non-markdown viewer', () => {
    const reported: { mode: string; live?: boolean }[] = []
    mount({
      viewerId: 'code',
      path: '/workspace/answer.ts',
      title: 'answer.ts',
      content: CODE,
      toolbar: 'host',
      onToolbarState: state => { reported.push({ mode: state.mode, live: state.live }) },
    })
    expect(reported.at(-1)).toEqual({ mode: 'preview', live: false })
  })

  it('drops the live layer for 源码 and brings it back for 实时', () => {
    const { host } = mount()
    expect(lineWith(host, 'mdliveH1')).toBeDefined()

    const source = tabs(container!).find(tab => tab.id.endsWith(':edit'))
    expect(source).toBeDefined()
    act(() => { source!.click() })
    expect(rendered(container!, 'mdliveH1').length).toBe(0)
    expect(rendered(container!, 'mdliveTableWrap').length).toBe(0)

    const live = tabs(container!).find(tab => tab.id.endsWith(':live'))
    expect(live).toBeDefined()
    act(() => { live!.click() })
    expect(lineWith(container!, 'mdliveH1')).toBeDefined()
    expect(rendered(container!, 'mdliveTableWrap').length).toBe(1)
  })
})
