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
 * Markdown live preview — the single-pane "render where you write" surface.
 *
 * The contract this spec pins down:
 *  - `live` is a third editor mode next to `preview` and `edit`; markdown gets
 *    it, every other viewer does not, and the mode strip reports it through
 *    `EditorToolbarState.live` so the host header can offer the same tab;
 *  - choosing 实时 keeps ONE pane: headings, emphasis, quotes, bullets, GFM
 *    tables and task boxes are rendered in place and the caret's own line
 *    keeps its Markdown source;
 *  - the layer is a CodeMirror StateField (it decorates the whole document, not
 *    a viewport slice), which is also what lets a table be a BLOCK widget;
 *  - a rendered table turns back into source on mousedown (the widget moves the
 *    caret onto the block), and a task box writes `[x]` back into the source;
 *  - leaving the tab drops the layer and the document is untouched, so nothing
 *    is lost by looking; documents above 5000 lines fall back to source.
 */
// @vitest-environment jsdom
import '../browser-globals.ts'

setupReactAct()

const CTX = {} as Context

/** One document that exercises every decoration the layer builds. */
const DOCUMENT = [
  '# 标题一',
  '',
  '正文 **粗体** 与 *斜体*。',
  '',
  '> 引用一行',
  '',
  '| 列 A | 列 B |',
  '| --- | :---: |',
  '| 1 | 2 |',
  '',
  '- 项目一',
  '- 项目二',
  '- [ ] 待办',
  '- [x] 已完成',
  '',
  '---',
  '',
  '## 标题二',
  '',
].join('\n')

/** Offset of a needle in the fixture (the caret lands in it). */
function at(needle: string): number {
  const index = DOCUMENT.indexOf(needle)
  if (index < 0)
    throw new Error(`missing fixture text: ${needle}`)
  return index
}

/**
 * A blank line to park the caret on: the caret's line always keeps its source
 *  (that is the editing affordance), and a blank line hides nothing.
 */
const PARK = DOCUMENT.indexOf('\n\n') + 1

/** Every element the live layer installs, by CSS-module suffix. */
function rendered(container: HTMLElement, suffix: string): Element[] {
  return [
    ...container.querySelectorAll(`[class*="${suffix}"]`),
  ]
}

/** The live layer decorates LINES for headings and the caret's own line. */
function lineWith(container: HTMLElement, suffix: string): HTMLElement | undefined {
  return [
    ...container.querySelectorAll<HTMLElement>('.cm-line'),
  ].find(line => (line.className ?? '').includes(suffix))
}

function tabs(container: HTMLElement): HTMLButtonElement[] {
  return [
    ...container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  ]
}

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

  const mount = (overrides: Partial<FileViewerProps> = {}): { host: HTMLElement, view: EditorView, store: ReturnType<typeof createSidebarStore> } => {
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
    return { host: host!, view: view!, store }
  }

  /**
   * Click the 实时 tab (ids end in the mode value, so the lookup survives
   *  locale changes) and hand back the editor host.
   */
  const openLive = (): HTMLElement => {
    const live = tabs(container!).find(tab => tab.id.endsWith(':live'))
    expect(live).toBeDefined()
    act(() => { live!.click() })
    expect(live!.getAttribute('aria-selected')).toBe('true')
    return container!.querySelector<HTMLElement>('[class*="editorCm"]')!
  }

  const caret = (view: EditorView, position: number): void => {
    act(() => {
      view.dispatch({
        selection: { anchor: position },
      })
    })
  }

  it('renders headings, emphasis, quotes, bullets, a table and task boxes once 实时 is chosen', () => {
    const { view } = mount()
    const host = openLive()
    caret(view, PARK)

    const heading = lineWith(host, 'mdliveH1')
    expect(heading).toBeDefined()
    // The marker is replaced, not merely coloured: the line reads as text.
    expect(heading!.textContent?.trim()).toBe('标题一')

    expect(rendered(host, 'mdliveStrong').length).toBeGreaterThan(0)
    expect(rendered(host, 'mdliveBullet').length).toBe(4)
    expect(lineWith(host, 'mdliveQuote')).toBeDefined()
    expect(rendered(host, 'mdliveTableWrap').length).toBe(1)
    // The center-aligned separator column is honoured on both header and body.
    const cells = [
      ...host.querySelectorAll<HTMLElement>('table th, table td'),
    ]
    expect(cells.map(cell => cell.style.textAlign)).toContain('center')
    expect(rendered(host, 'mdliveCheck').length).toBe(2)
    // The source markers survive in the document, only their rendering hides.
    expect(view.state.doc.toString()).toContain('**粗体**')
  })

  it('keeps the Markdown source on the caret line and renders every other line', () => {
    const { view } = mount()
    const host = openLive()
    caret(view, PARK)
    expect(lineWith(host, 'mdliveH1')!.textContent?.trim()).toBe('标题一')
    expect(lineWith(host, 'mdliveH2')!.textContent?.trim()).toBe('标题二')

    caret(view, at('# 标题一') + 2)

    // The caret's line shows its mark again (that is what "edit in place"
    // means: you type Markdown, you just do not stare at it).
    expect(lineWith(host, 'mdliveH1')!.textContent?.trim()).toBe('# 标题一')
    // Its neighbours keep rendering: the layer is per-line, not per-mode.
    expect(lineWith(host, 'mdliveH2')!.textContent?.trim()).toBe('标题二')

    caret(view, PARK)
    expect(lineWith(host, 'mdliveH1')!.textContent?.trim()).toBe('标题一')
  })

  it('turns a rendered table back into source when clicked', () => {
    const { view } = mount()
    const host = openLive()
    caret(view, PARK)
    const wrap = rendered(host, 'mdliveTableWrap')[0]
    expect(wrap).toBeDefined()

    const sourceRows = (): string[] => [
      ...host.querySelectorAll<HTMLElement>('.cm-line'),
    ]
      .map(line => line.textContent ?? '')
      .filter(text => text.includes('| --- |'))
    expect(sourceRows()).toHaveLength(0)

    act(() => {
      wrap!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    })

    expect(host.querySelectorAll('table').length).toBe(0)
    expect(sourceRows()).toHaveLength(1)
  })

  it('renders task boxes and writes the toggle back into the document', async () => {
    const { host, view } = mount()
    const live = openLive()
    caret(view, PARK)
    const boxes = [
      ...live.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ]
    expect(boxes.length).toBe(2)
    expect(boxes.map(box => box.checked)).toEqual([false, true])

    act(() => { boxes[0]!.click() })

    // The mark changes in the source; the document is the single truth.
    expect(view.state.doc.toString()).toContain('- [x] 待办')
    // CodeMirror applies the rebuilt decorations to the DOM on its next
    // update tick; the re-rendered boxes still reflect both marks.
    await vi.waitFor(() => {
      const after = [
        ...live.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
      ]
      expect(after.length).toBe(2)
      expect(after.map(box => box.checked)).toEqual([true, true])
    })
    expect(host.querySelectorAll('input[type="checkbox"]').length).toBe(2)
  })

  it('renders fenced code blocks and links like the preview and returns code to source on click', async () => {
    const sample = '# 标题\n\n正文 [链接](https://example.com) 与 `行内代码`。\n\n```ts\nconst answer = 42\n```\n\n结尾。\n'
    const { host, view } = mount({ content: sample, path: '/workspace/code-sample.md' })
    openLive()
    caret(view, sample.indexOf('\n\n') + 1)
    expect(container!.querySelector('[data-editor-mode]')?.getAttribute('data-editor-mode')).toBe('live')

    const code = host.querySelector<HTMLElement>('[class*="mdliveCodeBlock"]')
    expect(code, 'the fenced block renders as a preview-like code block').not.toBeNull()
    expect(code!.textContent).toContain('ts')
    expect(code!.textContent).toContain('const answer = 42')
    // The fence markers and language info are hidden while rendered.
    expect(host.querySelector('.cm-content')?.textContent).not.toContain('```')

    const link = host.querySelector<HTMLElement>('[class*="mdliveLink"]')
    expect(link?.textContent).toBe('链接')
    expect(host.querySelector('.cm-content')?.textContent).not.toContain('https://example.com')
    // The document keeps its Markdown source untouched.
    expect(view.state.doc.toString()).toBe(sample)

    // Clicking the rendered block drops the caret onto its first line and
    // exposes the editable Markdown source again.
    act(() => {
      code!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    })
    await vi.waitFor(() => {
      expect(host.querySelector('[class*="mdliveCodeBlock"]')).toBeNull()
      expect(host.querySelector('.cm-content')?.textContent).toContain('```ts')
    })
  })

  it('offers 预览 / 实时 / 编辑 for markdown and no mode strip for other viewers', () => {
    mount()
    expect(tabs(container!).map(tab => tab.id.split(':').at(-1))).toEqual(['preview', 'live', 'edit'])
    // Opening a markdown file still lands on the preview surface.
    expect(tabs(container!).find(tab => tab.id.endsWith(':preview'))!.getAttribute('aria-selected')).toBe('true')

    act(() => { root!.unmount() })
    container!.remove()
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)

    const { store } = mount({
      viewerId: 'code',
      path: '/workspace/answer.ts',
      title: 'answer.ts',
      content: CODE,
    })
    expect(tabs(container!).length).toBe(0)
    expect(rendered(container!, 'mdliveH1').length).toBe(0)
    // Non-markdown viewers keep the legacy default font and no font stepper.
    expect(rendered(container!, 'fontStepper').length).toBe(0)
    expect(store.getPrefs().pluginSettings.markdown).toBeUndefined()
  })

  it('reports the live mode to the host toolbar (that is how EditorHost offers 实时)', () => {
    const reported: { mode: string, live?: boolean }[] = []
    let controls: { setMode: (mode: 'preview' | 'edit' | 'live') => void } | null = null
    mount({
      toolbar: 'host',
      onToolbarState: (state) => { reported.push({ mode: state.mode, live: state.live }) },
      onToolbarControls: (value) => { controls = value },
    })

    expect(reported.at(-1)).toEqual({ mode: 'preview', live: true })
    expect(controls).not.toBeNull()

    act(() => { controls!.setMode('live') })
    expect(reported.at(-1)).toEqual({ mode: 'live', live: true })
  })

  it('never claims a live mode for a non-markdown viewer', () => {
    const reported: { mode: string, live?: boolean }[] = []
    mount({
      viewerId: 'code',
      path: '/workspace/answer.ts',
      title: 'answer.ts',
      content: CODE,
      toolbar: 'host',
      onToolbarState: (state) => { reported.push({ mode: state.mode, live: state.live }) },
    })
    expect(reported.at(-1)).toEqual({ mode: 'preview', live: false })
  })

  it('drops the live layer for 编辑 and brings it back for 实时', () => {
    mount()
    expect(rendered(container!, 'mdliveH1').length).toBe(0)

    openLive()
    expect(lineWith(container!, 'mdliveH1')).toBeDefined()

    const source = tabs(container!).find(tab => tab.id.endsWith(':edit'))
    expect(source).toBeDefined()
    act(() => { source!.click() })
    expect(rendered(container!, 'mdliveH1').length).toBe(0)
    expect(rendered(container!, 'mdliveBullet').length).toBe(0)

    const live = tabs(container!).find(tab => tab.id.endsWith(':live'))
    expect(live).toBeDefined()
    act(() => { live!.click() })
    expect(lineWith(container!, 'mdliveH1')).toBeDefined()
    expect(rendered(container!, 'mdliveBullet').length).toBe(4)
  })

  it('falls back to source for documents above 5000 lines', () => {
    const big = [
      '# big heading',
      ...Array.from({ length: 5000 }, (_, index) => `line ${index + 1}`),
    ].join('\n')
    const { view } = mount({ content: big })
    openLive()
    caret(view, big.length - 1)
    expect(rendered(container!, 'mdliveH1').length).toBe(0)
    expect(rendered(container!, 'mdliveBullet').length).toBe(0)
    // Still the editor surface, still the untouched source document.
    expect(view.state.doc.lines).toBe(5001)
    expect(view.state.doc.line(1).text).toBe('# big heading')
  })

  it('keeps the live layer in sync with preview when editing in place', async () => {
    const { view } = mount()
    openLive()
    act(() => {
      view.dispatch({
        changes: { from: 0, insert: 'intro ' },
      })
    })
    expect(view.state.doc.toString().startsWith('intro # 标题一')).toBe(true)
    // The edit is a normal dirty draft; saving remains explicit.
    expect(container!.querySelector('[title="Unsaved"], [title="未保存"]')).not.toBeNull()
    const preview = tabs(container!).find(tab => tab.id.endsWith(':preview'))
    act(() => { preview!.click() })
    expect(container!.querySelector('[class*="editorMd"]')?.textContent).toContain('intro')
  })
})
