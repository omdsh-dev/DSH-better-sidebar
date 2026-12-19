import type { Root } from 'react-dom/client'
import type { FileViewerProps } from '../../src/client/service.ts'
import type { SidebarStore } from '../../src/client/shell/state.ts'
import type { Context } from '../../src/shared/context-types.ts'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clampMarkdownFont, setMarkdownFontSize } from '../../src/client/editor/markdown-font.ts'
import { TextEditor } from '../../src/client/editor/text-editor.tsx'
import { parsePrefs } from '../../src/client/shell/prefs.ts'
import { createSidebarStore } from '../../src/client/shell/state.ts'
import { setupReactAct } from '../test-utils.ts'
/**
 * Markdown font-size stepper (issue #1153).
 *
 * The contract this spec pins down:
 *  - only editable markdown gets the − / px / + control; code and other
 *    viewers neither render it nor receive markdown's size variables;
 *  - each step moves 1px inside 10–32px, default 13px, clamped on stored or
 *    programmatic bad values;
 *  - preview and edit remember independent sizes (live shares the edit size);
 *    switching modes shows the active surface's own value;
 *  - every markdown editor sharing the sidebar store follows one click, and
 *    the value persists through the plugin settings blob, surviving a fresh
 *    store hydrated from the saved settings (a reload / reopen).
 */
// @vitest-environment jsdom
import '../browser-globals.ts'

setupReactAct()

const CTX = {} as Context
const DOCUMENT = '# 标题\n\n正文一行\n\n- 项目\n'

/** Fake settings document returned by settings.update (the host persists it). */
let serverValue: Record<string, unknown> = {}
const settingsUpdate = vi.fn(async (patch: Record<string, unknown>, _expectedRevision?: number) => {
  serverValue = { ...serverValue, pluginSettings: patch.pluginSettings }
  return { value: serverValue }
})

vi.mock('../../src/client/shell/api.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/client/shell/api.ts')>()
  return {
    ...actual,
    api: {
      ...actual.api,
      settingsUpdate: (...args: [Record<string, unknown>, number?]) => settingsUpdate(...args),
    },
  }
})

function view(container: HTMLElement): { root: HTMLElement, steppers: HTMLElement[], tabs: HTMLButtonElement[] } {
  return {
    root: container.firstElementChild as HTMLElement,
    steppers: [
      ...container.querySelectorAll<HTMLElement>('[data-md-font-stepper]'),
    ],
    tabs: [
      ...container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    ],
  }
}

const valueOf = (stepper: HTMLElement): string => stepper.querySelector('[data-md-font-value]')?.textContent ?? ''
function buttonOf(stepper: HTMLElement, action: 'decrease' | 'increase'): HTMLButtonElement {
  return stepper.querySelector<HTMLButtonElement>(`[data-md-font-action="${action}"]`)!
}

describe('markdown font stepper', () => {
  const roots: Root[] = []
  const containers: HTMLDivElement[] = []

  beforeEach(() => {
    localStorage.clear()
    serverValue = {}
    settingsUpdate.mockClear()
  })

  afterEach(() => {
    for (const root of roots.splice(0)) act(() => { root.unmount() })
    for (const container of containers.splice(0)) container.remove()
  })

  const mount = (store: SidebarStore = createSidebarStore(), overrides: Partial<FileViewerProps> = {}): {
    store: SidebarStore
    container: HTMLDivElement
  } => {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    containers.push(container)
    const props: FileViewerProps = {
      ctx: CTX,
      store,
      scope: { sessionId: 'font-stepper', cwd: '/workspace' },
      path: '/workspace/notes/paper.md',
      title: 'paper.md',
      viewerId: 'markdown',
      content: DOCUMENT,
      ...overrides,
    }
    act(() => { root.render(createElement(TextEditor, props)) })
    return { store, container }
  }

  const flushSettings = async (): Promise<void> => {
    await act(async () => {
      for (let index = 0; index < 5; index += 1) await Promise.resolve()
    })
  }

  it('starts at 13px for the preview and renders the stepper before the mode strip', () => {
    const { container } = mount()
    const { root, steppers, tabs } = view(container)
    expect(steppers).toHaveLength(1)
    expect(steppers[0]!.getAttribute('data-md-font-stepper')).toBe('preview')
    expect(valueOf(steppers[0]!)).toBe('13px')
    expect(root.style.getPropertyValue('--md-preview-font-size')).toBe('13px')
    expect(root.style.getPropertyValue('--md-edit-font-size')).toBe('13px')
    // The control sits in the header before the mode toggle.
    const header = container.querySelector('[class*="editorHeader"]')!
    const buttons = [
      ...header.querySelectorAll('button'),
    ]
    const decreaseIndex = buttons.indexOf(buttonOf(steppers[0]!, 'decrease'))
    const firstTabIndex = buttons.indexOf(tabs[0]!)
    expect(decreaseIndex).toBeGreaterThanOrEqual(0)
    expect(decreaseIndex).toBeLessThan(firstTabIndex)
  })

  it('steps preview and edit independently and keeps each remembered across mode switches', () => {
    const { container } = mount()
    const stepper = (): HTMLElement => view(container).steppers[0]!
    const click = (action: 'decrease' | 'increase'): void => {
      act(() => { buttonOf(stepper(), action).click() })
    }

    click('increase')
    expect(valueOf(stepper())).toBe('14px')
    expect(view(container).root.style.getPropertyValue('--md-preview-font-size')).toBe('14px')
    expect(view(container).root.style.getPropertyValue('--md-edit-font-size')).toBe('13px')

    const editTab = view(container).tabs.find(tab => tab.id.endsWith(':edit'))!
    act(() => { editTab.click() })
    expect(stepper().getAttribute('data-md-font-stepper')).toBe('edit')
    expect(valueOf(stepper())).toBe('13px')

    click('increase')
    click('increase')
    click('increase')
    expect(valueOf(stepper())).toBe('16px')
    expect(view(container).root.style.getPropertyValue('--md-edit-font-size')).toBe('16px')
    expect(view(container).root.style.getPropertyValue('--md-preview-font-size')).toBe('14px')

    const previewTab = view(container).tabs.find(tab => tab.id.endsWith(':preview'))!
    act(() => { previewTab.click() })
    expect(stepper().getAttribute('data-md-font-stepper')).toBe('preview')
    expect(valueOf(stepper())).toBe('14px')
  })

  it('shares the edit size with the live mode', () => {
    const { container } = mount()
    const liveTab = view(container).tabs.find(tab => tab.id.endsWith(':live'))!
    act(() => { liveTab.click() })
    const stepper = (): HTMLElement => view(container).steppers[0]!
    expect(stepper().getAttribute('data-md-font-stepper')).toBe('edit')
    expect(valueOf(stepper())).toBe('13px')
    act(() => { buttonOf(stepper(), 'increase').click() })
    expect(valueOf(stepper())).toBe('14px')
    expect(view(container).root.style.getPropertyValue('--md-edit-font-size')).toBe('14px')
    expect(view(container).root.style.getPropertyValue('--md-preview-font-size')).toBe('13px')
    // Live still renders with the layer installed after the font change.
    expect(container.querySelectorAll('[class*="mdliveH1"]').length).toBeGreaterThan(0)
  })

  it('clamps to 10–32, disables the bound buttons and ignores malformed input', () => {
    const { store, container } = mount()
    const stepper = (): HTMLElement => view(container).steppers[0]!
    expect(clampMarkdownFont(Number.NaN)).toBe(13)
    expect(clampMarkdownFont(1)).toBe(10)
    expect(clampMarkdownFont(99)).toBe(32)
    expect(clampMarkdownFont(17.4)).toBe(17)

    act(() => { setMarkdownFontSize(store, 'preview', 5) })
    expect(valueOf(stepper())).toBe('10px')
    expect(buttonOf(stepper(), 'decrease').disabled).toBe(true)
    expect(buttonOf(stepper(), 'increase').disabled).toBe(false)

    act(() => { setMarkdownFontSize(store, 'preview', 99) })
    expect(valueOf(stepper())).toBe('32px')
    expect(buttonOf(stepper(), 'increase').disabled).toBe(true)
    expect(buttonOf(stepper(), 'decrease').disabled).toBe(false)

    // A malformed persisted pair falls back per surface and clamps the other.
    store.setPrefs({
      ...store.getPrefs(),
      pluginSettings: {
        ...store.getPrefs().pluginSettings,
        markdown: { previewFontPx: 999, editFontPx: 'garbage' },
      },
    })
    const previewTab = view(container).tabs.find(tab => tab.id.endsWith(':preview'))!
    act(() => { previewTab.click() })
    expect(valueOf(stepper())).toBe('32px')
    const editTab = view(container).tabs.find(tab => tab.id.endsWith(':edit'))!
    act(() => { editTab.click() })
    expect(valueOf(stepper())).toBe('13px')
  })

  it('shares one value across markdown tabs in the same window', () => {
    const store = createSidebarStore()
    const first = mount(store)
    const second = mount(store, { path: '/workspace/notes/other.md', title: 'other.md' })
    const firstStepper = (): HTMLElement => view(first.container).steppers[0]!
    const secondStepper = (): HTMLElement => view(second.container).steppers[0]!
    act(() => { buttonOf(firstStepper(), 'increase').click() })
    expect(valueOf(firstStepper())).toBe('14px')
    expect(valueOf(secondStepper())).toBe('14px')
    expect(view(second.container).root.style.getPropertyValue('--md-preview-font-size')).toBe('14px')
  })

  it('persists the pair in pluginSettings and restores it on a fresh store after reload', async () => {
    const store = createSidebarStore()
    store.setPrefs({
      ...store.getPrefs(),
      pluginSettings: {
        editor: {
          openWith: ['demo'],
        },
        markdown: { previewFontPx: 13, editFontPx: 13, extra: 'kept' },
      },
    })
    const { container } = mount(store)
    const stepper = (): HTMLElement => view(container).steppers[0]!
    act(() => { buttonOf(stepper(), 'increase').click() })
    act(() => { buttonOf(stepper(), 'increase').click() })
    await flushSettings()

    expect(settingsUpdate).toHaveBeenCalled()
    const saved = serverValue.pluginSettings as Record<string, Record<string, unknown>>
    expect(saved.markdown?.previewFontPx).toBe(15)
    expect(saved.markdown?.editFontPx).toBe(13)
    expect(saved.markdown?.extra).toBe('kept')
    expect(saved.editor?.openWith).toEqual(['demo'])
    expect(store.getPrefs().pluginSettings.markdown?.previewFontPx).toBe(15)

    // Simulate a reload / reopen: a brand-new store hydrated from the settings
    // document the host persisted renders the saved 15px preview size.
    const reopened = createSidebarStore()
    reopened.setPrefs(parsePrefs(serverValue))
    const after = mount(reopened)
    expect(valueOf(view(after.container).steppers[0]!)).toBe('15px')
    expect(view(after.container).root.style.getPropertyValue('--md-preview-font-size')).toBe('15px')
    expect(view(after.container).root.style.getPropertyValue('--md-edit-font-size')).toBe('13px')
  })

  it('keeps non-markdown viewers free of the control and of markdown font variables', () => {
    const store = createSidebarStore()
    store.setPrefs({
      ...store.getPrefs(),
      pluginSettings: {
        markdown: { previewFontPx: 22, editFontPx: 24 },
      },
    })
    const code = mount(store, {
      viewerId: 'code',
      path: '/workspace/answer.ts',
      title: 'answer.ts',
      content: 'export const answer = 42\n',
    })
    expect(view(code.container).steppers).toHaveLength(0)
    expect(view(code.container).root.style.getPropertyValue('--md-preview-font-size')).toBe('')
    expect(view(code.container).root.style.getPropertyValue('--md-edit-font-size')).toBe('')
    // Markdown still gets its saved pair.
    const markdown = mount(store)
    expect(valueOf(view(markdown.container).steppers[0]!)).toBe('22px')
    expect(view(markdown.container).root.style.getPropertyValue('--md-edit-font-size')).toBe('24px')
  })
})
