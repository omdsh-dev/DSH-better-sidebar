import type { ClueSelectionActionRequest, ClueSelectionActionTarget } from '../../src/client/clues/selection-actions.tsx'
import type { FileViewerProps } from '../../src/client/service.ts'
import type { Context } from '../../src/shared/context-types.ts'
import type { RenderedRoot } from '../test-utils.ts'
import { EditorView } from '@codemirror/view'
import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { setClueSelectionActionContext, setClueSelectionActionStarter } from '../../src/client/clues/selection-actions.tsx'
import * as editorHostModule from '../../src/client/editor/editor-host.tsx'
import { TextEditor } from '../../src/client/editor/text-editor.tsx'
import { createBetterSidebarService } from '../../src/client/service.ts'
import { createSidebarStore } from '../../src/client/shell/state.ts'
import { renderRoot, setupReactAct } from '../test-utils.ts'
/** Per-editor selection ownership crosses the lazy viewer boundary by props. */
// @vitest-environment jsdom
import '../browser-globals.ts'

setupReactAct()
beforeAll(() => {
  Object.defineProperty(navigator, 'language', { value: 'en-US', configurable: true })
  // jsdom does not implement Range#getClientRects; CodeMirror's deferred
  // measurement reaches it after the test when a key event triggers a frame.
  if (typeof Range.prototype.getClientRects !== 'function') {
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  }
})
let root: RenderedRoot | undefined
afterEach(() => {
  root?.unmount(); root = undefined
  setClueSelectionActionContext(null); setClueSelectionActionStarter(undefined)
  window.getSelection()?.removeAllRanges()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})
async function flush(): Promise<void> { await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }) }
async function settle(): Promise<void> { await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) }) }
async function confirmEditChip(id: string): Promise<void> {
  act(() => { document.querySelector<HTMLButtonElement>('[data-clue-selection-action="rewrite"]')!.click() })
  act(() => { document.querySelector<HTMLButtonElement>(`[data-selection-edit-chip="${id}"]`)!.click() })
  act(() => { document.querySelector<HTMLButtonElement>('[data-selection-edit-confirm]')!.click() })
  await flush()
}
function context(snapshot: Record<string, unknown> = {}): Context {
  return {
    get: (name: string) => name === 'workspaces'
      ? {
          list: {
            getSnapshot: () => ({
              phase: 'ready',
              state: 'idle',
              archivedSessionIds: [],
              items: [
                {
                  workspaceId: 'w',
                  path: '/repo',
                  sessionIds: ['s'],
                },
              ],
              ...snapshot,
            }),
          },
        }
      : undefined,
  } as unknown as Context
}
function target(ctx: Context, sessionId: string, path: string): ClueSelectionActionTarget | undefined {
  return (editorHostModule as unknown as { editorSelectionTargetOf: (ctx: Context, sessionId: string, path: string) => ClueSelectionActionTarget | undefined }).editorSelectionTargetOf(ctx, sessionId, path)
}
function selectPreview(container: ParentNode): void {
  const text = container.querySelector<HTMLElement>('[class*="editorMd"] p')!
  expect(text).not.toBeNull()
  const range = document.createRange(); range.selectNodeContents(text)
  showPreviewMenu(text, range)
}
function showPreviewMenu(target: Element, range: Range): void {
  Object.defineProperty(range, 'getBoundingClientRect', {
    value: () => ({
      left: 40,
      right: 240,
      top: 100,
      bottom: 120,
      width: 200,
      height: 20,
    }),
  })
  const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range)
  act(() => { target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })) })
}
function fileProps(ctx: Context, path: string): FileViewerProps {
  return {
    ctx,
    path,
    title: 'note.md',
    viewerId: 'markdown',
    content: 'Selected file text',
    store: createSidebarStore(),
    scope: { sessionId: 's', cwd: '/repo/.worktrees/feature' },
    toolbar: 'host',
  }
}

describe('exact editor resource projection', () => {
  it('uses the registered workspace root rather than the session worktree root', () => {
    expect(target(context(), 's', '/repo/.worktrees/feature/note.md')).toEqual({
      workspaceId: 'w',
      sessionId: 's',
      resource: {
        sourceId: 'builtin.files',
        typeId: 'builtin.files.markdown',
        locator: {
          root: { kind: 'workspace', workspaceId: 'w' },
          path: '.worktrees/feature/note.md',
          dialect: 'posix',
        },
      },
    })
  })
  it.each([
    '/outside/note.md',
    '/repo',
    '/repo/../outside/note.md',
    'relative.md',
  ])('refuses an unproven file path %s', (path) => {
    expect(target(context(), 's', path)).toBeUndefined()
  })
  it.each([
    { phase: 'pending' },
    { state: 'error' },
    {
      archivedSessionIds: ['s'],
    },
    { archivedSessionIds: undefined },
    {
      items: [
        {
          path: '/repo',
          sessionIds: ['s'],
        },
      ],
    },
    {
      items: [
        {
          workspaceId: 'w',
          path: '/repo',
          sessionIds: ['other'],
        },
      ],
    },
    {
      items: [
        {
          workspaceId: 'w',
          path: '/repo',
          sessionIds: ['s'],
        },
        {
          workspaceId: 'w',
          path: '/other',
          sessionIds: ['s'],
        },
      ],
    },
  ])('keeps fallback when workspace evidence is incomplete: %j', (snapshot) => {
    expect(target(context(snapshot), 's', '/repo/note.md')).toBeUndefined()
  })
  it('uses native Windows locator semantics and the exact text type', () => {
    const ctx = context({
      items: [
        {
          workspaceId: 'win',
          path: 'C:\\repo',
          sessionIds: ['s'],
        },
      ],
    })
    expect(target(ctx, 's', 'C:\\repo\\src\\a.ts')).toEqual({
      workspaceId: 'win',
      sessionId: 's',
      resource: {
        sourceId: 'builtin.files',
        typeId: 'builtin.files.text',
        locator: {
          root: { kind: 'workspace', workspaceId: 'win' },
          path: 'src/a.ts',
          dialect: 'win32',
        },
      },
    })
  })
})

describe('textEditor selection channel', () => {
  it('keeps two retained editor targets independent without a global target overwrite', async () => {
    const start = vi.fn(async (_request: ClueSelectionActionRequest) => ({}))
    setClueSelectionActionStarter(start)
    const ctx = context()
    root = renderRoot(createElement('div', null, createElement('div', { 'data-editor': 'first' }, createElement(TextEditor, {
      ...fileProps(ctx, '/repo/first.md'),
      content: 'First editor text',
      resolveSelectionTarget: () => target(ctx, 's', '/repo/first.md'),
    })), createElement('div', { 'data-editor': 'second' }, createElement(TextEditor, {
      ...fileProps(ctx, '/repo/second.md'),
      content: 'Second editor text',
      resolveSelectionTarget: () => target(ctx, 's', '/repo/second.md'),
    }))))
    await flush()
    selectPreview(root.container.querySelector('[data-editor="first"]')!)
    await confirmEditChip('expand')
    selectPreview(root.container.querySelector('[data-editor="second"]')!)
    await confirmEditChip('expand')
    expect(start.mock.calls[0]![0]).toMatchObject({
      selection: 'First editor text',
      resource: {
        locator: { path: 'first.md' },
      },
    })
    expect(start.mock.calls[1]![0]).toMatchObject({
      selection: 'Second editor text',
      resource: {
        locator: { path: 'second.md' },
      },
    })
    expect(root.container.querySelector('[data-clue-selection-surface]')).toBeNull()
  })

  it('uses the explicit resolver without a second wrapper or singleton target', async () => {
    const start = vi.fn(async (_request: ClueSelectionActionRequest) => ({}))
    setClueSelectionActionStarter(start)
    const ctx = context()
    const path = '/repo/.worktrees/feature/note.md'
    const props = {
      ...fileProps(ctx, path),
      resolveSelectionTarget: () => target(ctx, 's', path),
    }
    root = renderRoot(createElement(TextEditor, props))
    await flush()
    selectPreview(root.container)
    expect(document.querySelectorAll('[data-clue-selection-action="rewrite"]')).toHaveLength(1)
    expect(root.container.querySelector('[data-clue-selection-surface]')).toBeNull()
    await confirmEditChip('expand')
    expect(start).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: 'w',
      sessionId: 's',
      resource: target(ctx, 's', path)!.resource,
      action: 'expand',
      target: 'side',
      selection: 'Selected file text',
    }))
  })
  it('keeps legacy insertion addressed to the editor session when no target is provable', async () => {
    const insert = vi.fn(() => true)
    setClueSelectionActionContext({ onInsert: insert })
    root = renderRoot(createElement(TextEditor, {
      ...fileProps(context({ phase: 'pending' }), '/repo/note.md'),
      resolveSelectionTarget: () => undefined,
    }))
    await flush()
    selectPreview(root.container)
    expect(document.querySelector('[data-clue-selection-action="rewrite"]')).toBeNull()
    expect(document.querySelector('[data-clue-selection-action="translate"]')).not.toBeNull()
    const button = document.querySelector<HTMLButtonElement>('[data-clue-selection-action="insertMain"]')!
    act(() => { button.click() })
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's',
      insert: expect.any(String),
    }))
  })
  it('passes an event-time resolver from the actual host to any lazy viewer', async () => {
    const store = createSidebarStore()
    const service = createBetterSidebarService(store)
    let received: (FileViewerProps & { resolveSelectionTarget?: () => ClueSelectionActionTarget | undefined }) | undefined
    service.registerFileViewer({
      id: 'capture',
      exts: ['md'],
      fetchStrategy: 'none',
      component: (props) => { received = props; return createElement('p', null, 'viewer') },
    })
    const registry = context()
    const ctx = {
      get: (name: string) => name === 'betterSidebar'
        ? service
        : registry.get(name as never),
    } as unknown as Context
    root = renderRoot(createElement(editorHostModule.EditorHost, {
      ctx,
      store,
      scope: { sessionId: 's', cwd: '/repo/.worktrees/feature' },
      tab: {
        id: 'editor',
        type: 'editor',
        title: 'note.md',
        path: '/repo/.worktrees/feature/note.md',
        meta: { treeOpen: false },
      },
      expanded: [],
      revealed: [],
      onToggleDir: () => {},
      onReferenceFile: () => {},
    }))
    await flush()
    expect(received?.resolveSelectionTarget).toBeTypeOf('function')
    expect(received!.resolveSelectionTarget!()).toMatchObject({
      workspaceId: 'w',
      sessionId: 's',
      resource: {
        locator: { path: '.worktrees/feature/note.md' },
      },
    })
  })
})

it('inserts a long editor selection as a compact chip payload without file appearance', async () => {
  const selected = 'Long selected content '.repeat(40)
  const insert = vi.fn((_input: unknown) => true)
  setClueSelectionActionContext({ onInsert: insert })
  const ctx = context()
  root = renderRoot(createElement(TextEditor, {
    ...fileProps(ctx, '/repo/note.md'),
    content: selected,
    scope: { sessionId: 's', cwd: '/repo' },
    resolveSelectionTarget: () => target(ctx, 's', '/repo/note.md'),
  }))
  await flush()
  selectPreview(root.container)
  act(() => { document.querySelector<HTMLButtonElement>('[data-clue-selection-action="insertMain"]')!.click() })
  await flush()
  expect(insert).toHaveBeenCalledTimes(1)
  const payload = insert.mock.calls[0]![0] as { selection: string, insert: string, reference: { label: string, text: string, appearance?: string } }
  expect(payload.selection).toBe(selected.trimEnd())
  expect(payload.reference.label).toBe('note.md:1')
  expect(payload.reference.text).toContain(selected.trimEnd())
  expect(payload.reference.text).toMatch(/^```note\.md:1\n/)
  expect(payload.insert).toBe(payload.reference.text)
  expect(payload.reference).not.toHaveProperty('appearance')
})

it.each([
  {
    name: 'inline math with prose',
    content: String.raw`Before $\frac{a}{b}$ after.`,
    selector: 'p',
    quote: String.raw`Before $\frac{a}{b}$ after.`,
    location: 'note.md:1',
  },
  {
    name: 'part of an inline formula',
    content: String.raw`Before $x^2$ after.`,
    selector: '.katex-html .mord',
    quote: '$x^2$',
    location: 'note.md:1',
  },
  {
    name: 'display math',
    content: '$$\nx^{2} + y^{2}\n$$',
    selector: '.katex-display .katex-html',
    quote: '$$x^{2} + y^{2}$$',
    location: 'note.md',
  },
  {
    name: 'the display math wrapper',
    content: '$$\nx^{2} + y^{2}\n$$',
    selector: '.katex-display',
    quote: '$$x^{2} + y^{2}$$',
    location: 'note.md',
  },
])('inserts rendered $name as LaTeX', async ({ content, selector, quote, location }) => {
  const insert = vi.fn(() => true)
  setClueSelectionActionContext({ onInsert: insert })
  root = renderRoot(createElement(TextEditor, {
    ...fileProps(context(), '/repo/note.md'),
    content,
    scope: { sessionId: 's', cwd: '/repo' },
  }))
  await flush()
  const target = root.container.querySelector<HTMLElement>(`[class*="editorMd"] ${selector}`)!
  expect(target).not.toBeNull()
  const range = document.createRange()
  range.selectNodeContents(target)
  const original = range.toString()
  expect(original).not.toBe(quote)

  // jsdom has no rendered-text getter. The browser mount covers paragraph layout.
  const innerText = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'innerText')
  Object.defineProperty(HTMLElement.prototype, 'innerText', {
    configurable: true,
    get(this: HTMLElement) { return this.textContent },
  })
  try {
    showPreviewMenu(target, range)
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-clue-selection-action="insertMain"]')!.click() })
    expect(insert).toHaveBeenCalledOnce()
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      selection: quote,
      reference: expect.objectContaining({ label: location, text: `\`\`\`${location}\n${quote}\n\`\`\`` }),
    }))
  }
  finally {
    if (innerText === undefined)
      Reflect.deleteProperty(HTMLElement.prototype, 'innerText')
    else Object.defineProperty(HTMLElement.prototype, 'innerText', innerText)
  }
})

it('keeps CodeMirror focused for the selection control, moves focus into its controls, and deletes selections with Backspace/Delete', async () => {
  vi.spyOn(EditorView.prototype, 'coordsAtPos').mockReturnValue({
    left: 40,
    right: 240,
    top: 100,
    bottom: 120,
  })
  const ctx = context()
  root = renderRoot(createElement(TextEditor, {
    ...fileProps(ctx, '/repo/note.ts'),
    viewerId: 'code',
    content: 'alpha beta\ngamma delta',
    scope: { sessionId: 's', cwd: '/repo' },
    resolveSelectionTarget: () => target(ctx, 's', '/repo/note.ts'),
  }))
  await flush()
  const host = root.container.querySelector<HTMLElement>('.cm-editor')!
  const editor = EditorView.findFromDOM(host)!
  expect(editor).toBeDefined()
  act(() => {
    editor.focus(); editor.dispatch({
      selection: { anchor: 0, head: 5 },
    })
  })
  await settle()
  const menu = document.querySelector('[data-clue-selection-menu]')
  expect(menu).not.toBeNull()
  // The editor keeps focus while the pill is open (the former auto-focus
  // moved it to the first action and swallowed Backspace/Delete).
  expect(document.activeElement?.getAttribute('data-clue-selection-action')).toBeNull()
  expect(editor.hasFocus).toBe(true)

  act(() => {
    editor.contentDOM.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Backspace',
      code: 'Backspace',
      keyCode: 8,
      which: 8,
      bubbles: true,
      cancelable: true,
    }))
  })
  await settle()
  expect(editor.state.doc.toString()).toBe(' beta\ngamma delta')
  expect(document.querySelector('[data-clue-selection-menu]')).toBeNull()

  act(() => { editor.focus() })
  expect(editor.hasFocus).toBe(true)
  act(() => {
    editor.dispatch({
      selection: { anchor: 1, head: 5 },
    })
  })
  await settle()
  expect(document.querySelector('[data-clue-selection-menu]')).not.toBeNull()
  act(() => {
    editor.contentDOM.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Delete',
      code: 'Delete',
      keyCode: 46,
      which: 46,
      bubbles: true,
      cancelable: true,
    }))
  })
  await settle()
  expect(editor.state.doc.toString()).toBe(' \ngamma delta')
  expect(document.querySelector('[data-clue-selection-menu]')).toBeNull()

  // Opening Edit moves focus into its input while keeping the control mounted.
  act(() => { editor.focus() })
  await settle()
  act(() => {
    editor.dispatch({
      selection: { anchor: 2, head: 7 },
    })
  })
  await settle()
  const rewrite = document.querySelector<HTMLButtonElement>('[data-clue-selection-action="rewrite"]')!
  expect(rewrite).not.toBeNull()
  act(() => { rewrite.click() })
  await settle()
  expect(document.querySelector('[data-selection-edit]')).not.toBeNull()
  expect(document.activeElement?.getAttribute('data-selection-edit-input')).toBe('')
})

it('suppresses the CodeMirror selection menu during a pointer drag and anchors outside the full multi-line bounds on release', async () => {
  Object.defineProperty(window, 'innerHeight', { value: 768, configurable: true })
  vi.spyOn(EditorView.prototype, 'coordsAtPos').mockImplementation((pos: number) => (
    pos <= 5
      ? {
          left: 40,
          right: 240,
          top: 40,
          bottom: 60,
        }
      : {
          left: 40,
          right: 240,
          top: 200,
          bottom: 220,
        }
  ))
  const ctx = context()
  root = renderRoot(createElement(TextEditor, {
    ...fileProps(ctx, '/repo/note.ts'),
    viewerId: 'code',
    content: 'line one\nline two\nline three\nline four',
    scope: { sessionId: 's', cwd: '/repo' },
    resolveSelectionTarget: () => target(ctx, 's', '/repo/note.ts'),
  }))
  await flush()
  const cmEditor = root.container.querySelector<HTMLElement>('.cm-editor')!
  const editorHost = cmEditor.parentElement!
  const editor = EditorView.findFromDOM(cmEditor)!

  // Start a primary pointer drag and sweep across multiple lines: menu must stay hidden mid-drag.
  act(() => {
    editor.focus()
    editorHost.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    editor.dispatch({
      selection: { anchor: 0, head: 24 },
    })
  })
  await flush()
  expect(document.querySelector('[data-clue-selection-menu]')).toBeNull()

  // Release pointer: menu appears below the entire selection band (bottom=220), never covering lines 40..220.
  act(() => {
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
  })
  await flush()
  const menu = document.querySelector<HTMLElement>('[data-clue-selection-menu]')!
  expect(menu).not.toBeNull()
  expect(menu.style.top).toBe('220px')
  expect(menu.getAttribute('data-selection-placement')).toBe('below')
})
