import type { SelectionSettings } from '../../src/shared/selection-settings.ts'
import type { RenderedRoot } from '../test-utils.ts'
import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { SelectionActionMenu, setClueSelectionActionStarter, setSelectionMenuSettings } from '../../src/client/clues/selection-actions.tsx'
import { REWRITE_PROMPTS, selectionSettingsOf } from '../../src/shared/selection-settings.ts'
import { renderRoot, setupReactAct } from '../test-utils.ts'
/** Configured selection control: quote pill, translate panel, edit prompt + chips + diff, and agent fallback. */
// @vitest-environment jsdom
import '../browser-globals.ts'

setupReactAct()
beforeAll(() => { Object.defineProperty(navigator, 'language', { value: 'en-US', configurable: true }) })
let root: RenderedRoot | undefined
const base = {
  workspaceId: 'w',
  sessionId: 's',
  resource: { clueId: 'c' },
  selection: 'Original selection',
  insert: 'Original selection',
  left: 100,
  top: 100,
}
afterEach(() => {
  root?.unmount(); root = undefined
  setClueSelectionActionStarter(undefined)
  setSelectionMenuSettings(selectionSettingsOf({}), () => 'en')
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals()
})
function mount(settings = selectionSettingsOf({}), props = {}) {
  setSelectionMenuSettings(settings, () => 'ja')
  root = renderRoot(createElement(SelectionActionMenu, {
    ...base,
    ...props,
  }))
}
function action(id: string): HTMLButtonElement | null { return document.querySelector<HTMLButtonElement>(`[data-clue-selection-action="${id}"]`) }
function actions(surface: ParentNode = document): (string | null)[] {
  return [
    ...surface.querySelectorAll('[data-clue-selection-action]'),
  ].map(node => node.getAttribute('data-clue-selection-action'))
}
function configured(patch: Partial<SelectionSettings>): SelectionSettings {
  return {
    ...selectionSettingsOf({}),
    ...patch,
  }
}
async function flush(): Promise<void> { await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }) }
async function click(id: string): Promise<void> {
  await act(async () => { action(id)!.click(); await Promise.resolve() })
  await flush()
}
async function clickNode(node: Element): Promise<void> {
  await act(async () => { (node as HTMLButtonElement).click(); await Promise.resolve() })
  await flush()
}
function setInputValue(input: HTMLInputElement, value: string): void {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify({ ok: true, value }), {
    headers: { 'content-type': 'application/json' },
  })
}

it('shows the quote pill with the four ordered actions and leaves editor focus alone when autoFocus is off', () => {
  const close = vi.fn()
  mount(undefined, { autoFocus: false, onClose: close })
  expect(actions()).toEqual([
    'insertMain',
    'insertSide',
    'translate',
    'rewrite',
  ])
  const labels = [
    ...document.querySelectorAll('[data-clue-selection-action]'),
  ].map(node => node.textContent?.trim())
  expect(labels).toEqual([
    'Quote',
    'Quote in sidebar',
    'Translate',
    'Edit',
  ])
  const toolbar = document.querySelector('[role="toolbar"]')!
  expect(toolbar.getAttribute('aria-label')).toBe('Selection actions')
  expect(document.querySelector('[data-clue-selection-menu]')?.getAttribute('role')).toBeNull()
  expect(document.activeElement?.getAttribute('data-clue-selection-action')).toBeNull()
  root!.unmount(); root = undefined
  mount(undefined, { onClose: close })
  expect(document.activeElement?.getAttribute('data-clue-selection-action')).toBe('insertMain')
})

it('uses the requested zh labels for the pill, edit form, chips and diff actions', async () => {
  Object.defineProperty(navigator, 'language', { value: 'zh-CN', configurable: true })
  try {
    mount(undefined, {
      autoFocus: false,
      applyRewrite: () => true,
    })
    expect([
      ...document.querySelectorAll('[data-clue-selection-action]'),
    ].map(node => node.textContent?.trim()))
      .toEqual(['引用', '侧栏引用', '翻译', '编辑'])
    await click('rewrite')
    expect(document.querySelector('[data-selection-edit-input]')?.getAttribute('placeholder')).toBe('描述编辑内容...')
    expect(document.querySelector('[data-selection-edit-confirm]')?.textContent).toContain('确认')
    expect([
      ...document.querySelectorAll('[data-selection-edit-chip]'),
    ].map(node => node.textContent?.trim()))
      .toEqual(['扩写', '去 AI 味', '缩写', '续写'])
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ text: '改写结果' })))
    await clickNode(document.querySelector('[data-selection-edit-chip="expand"]')!)
    await clickNode(document.querySelector('[data-selection-edit-confirm]')!)
    expect(document.querySelector('[data-selection-diff-reject]')?.textContent).toBe('拒绝')
    expect(document.querySelector('[data-selection-diff-accept]')?.textContent).toBe('接受')
  }
  finally {
    Object.defineProperty(navigator, 'language', { value: 'en-US', configurable: true })
  }
})

it('opens Edit with the placeholder, disabled Confirm, and quick chips; Escape closes the control', async () => {
  const close = vi.fn()
  mount(undefined, { onClose: close })
  await click('rewrite')
  const panel = document.querySelector('[data-selection-edit]')!
  expect(panel).not.toBeNull()
  const input = document.querySelector<HTMLInputElement>('[data-selection-edit-input]')!
  expect(input.getAttribute('placeholder')).toBe('Describe the edit...')
  expect(document.activeElement).toBe(input)
  const confirm = document.querySelector<HTMLButtonElement>('[data-selection-edit-confirm]')!
  expect(confirm.disabled).toBe(true)
  expect(confirm.textContent).toContain('Confirm')
  const chips = [
    ...document.querySelectorAll('[data-selection-edit-chip]'),
  ]
  expect(chips.map(node => node.getAttribute('data-selection-edit-chip'))).toEqual([
    'expand',
    'humanize',
    'shorten',
    'continue',
  ])
  expect(chips.map(node => node.textContent?.trim())).toEqual([
    'Expand',
    'Naturalize',
    'Shorten',
    'Continue',
  ])
  // Selecting a chip enables Confirm; clicking it again deselects and disables.
  await clickNode(chips[0]!)
  expect(chips[0]!.getAttribute('data-active')).toBe('true')
  expect(chips[0]!.getAttribute('aria-pressed')).toBe('true')
  expect(confirm.disabled).toBe(false)
  await clickNode(chips[0]!)
  expect(chips[0]!.getAttribute('data-active')).toBeNull()
  expect(confirm.disabled).toBe(true)
  // Typing a description also enables Confirm.
  setInputValue(input, 'Make it formal')
  expect(confirm.disabled).toBe(false)
  act(() => { panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(close).toHaveBeenCalledOnce()
})

it('runs a direct rewrite, shows a scrollable diff panel, and applies only on Accept', async () => {
  const fetch = vi.fn(async () => jsonResponse({ text: 'Rewritten selection.' }))
  vi.stubGlobal('fetch', fetch)
  const apply = vi.fn(() => true)
  const close = vi.fn()
  mount(undefined, { applyRewrite: apply, onClose: close })
  await click('rewrite')
  await clickNode(document.querySelector('[data-selection-edit-chip="expand"]')!)
  await clickNode(document.querySelector('[data-selection-edit-confirm]')!)
  expect(apply).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
  expect(String(url)).toContain('/sidebar/api/selection.rewrite')
  expect(JSON.parse(init.body as string)).toEqual({
    sessionId: 's',
    text: 'Original selection',
    instruction: REWRITE_PROMPTS.expand,
  })
  const view = document.querySelector('[data-selection-diff-view]')!
  expect(view).not.toBeNull()
  expect(view.querySelector('[data-selection-diff]')?.textContent).toContain('Original selection')
  expect(view.querySelector('[data-selection-diff]')?.textContent).toContain('Rewritten selection.')
  const accept = view.querySelector('[data-selection-diff-accept]') as HTMLButtonElement
  const reject = view.querySelector('[data-selection-diff-reject]') as HTMLButtonElement
  expect(accept.textContent).toBe('Accept')
  expect(reject.textContent).toBe('Reject')
  await clickNode(accept)
  expect(apply).toHaveBeenCalledWith('Rewritten selection.')
  expect(close).toHaveBeenCalledOnce()
})

it('combines a quick chip with typed text and rejects a diff without changing the editor', async () => {
  const fetch = vi.fn(async () => jsonResponse({ text: 'Shorter, natural selection.' }))
  vi.stubGlobal('fetch', fetch)
  const apply = vi.fn(() => true)
  const close = vi.fn()
  mount(undefined, { applyRewrite: apply, onClose: close })
  await click('rewrite')
  await clickNode(document.querySelector('[data-selection-edit-chip="humanize"]')!)
  setInputValue(document.querySelector<HTMLInputElement>('[data-selection-edit-input]')!, 'Keep it short')
  await clickNode(document.querySelector('[data-selection-edit-confirm]')!)
  const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
  expect(JSON.parse(init.body as string).instruction).toBe(`${REWRITE_PROMPTS.humanize}\n\nKeep it short`)
  await clickNode(document.querySelector('[data-selection-diff-reject]')!)
  expect(apply).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
})

it('shows inline busy feedback while rewriting without the centered loading mask', async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const fetch = vi.fn(async () => {
    await gate
    return jsonResponse({ text: 'Rewritten.' })
  })
  vi.stubGlobal('fetch', fetch)
  const apply = vi.fn(() => true)
  mount(undefined, { applyRewrite: apply })
  await click('rewrite')
  await clickNode(document.querySelector('[data-selection-edit-chip="shorten"]')!)
  act(() => { document.querySelector<HTMLButtonElement>('[data-selection-edit-confirm]')!.click() })
  await act(async () => { await Promise.resolve() })
  const confirm = document.querySelector<HTMLButtonElement>('[data-selection-edit-confirm]')!
  expect(confirm.getAttribute('aria-busy')).toBe('true')
  expect(confirm.querySelector('[data-loading-indicator]')).not.toBeNull()
  expect(document.querySelector('[data-loading-indicator][data-centered]')).toBeNull()
  expect(document.querySelector<HTMLButtonElement>('[data-selection-edit-chip="expand"]')!.disabled).toBe(true)
  release()
  await flush()
  expect(document.querySelector('[data-selection-diff-view]')).not.toBeNull()
})

it('shows translation inline loading, result panel with compact Back/Copy buttons, and cancellation on Back', async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const fetch = vi.fn(async () => {
    await gate
    return jsonResponse({ text: 'Translated selection.' })
  })
  vi.stubGlobal('fetch', fetch)
  const copy = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: copy },
    configurable: true,
  })
  const close = vi.fn()
  const restoreFocus = vi.fn()
  mount(configured({ translationModel: 'provider/model/with-slash' }), { onClose: close, restoreFocus })
  act(() => { action('translate')!.click() })
  await act(async () => { await Promise.resolve() })
  const busyTranslate = action('translate')!
  expect(busyTranslate.getAttribute('aria-busy')).toBe('true')
  expect(busyTranslate.querySelector('[data-loading-indicator]')).not.toBeNull()
  expect(document.querySelector('[data-loading-indicator][data-centered]')).toBeNull()
  const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
  expect(String(url)).toContain('/sidebar/api/selection.translate')
  expect(JSON.parse(init.body as string)).toEqual({
    sessionId: 's',
    text: base.selection,
    language: 'ja',
    model: { provider: 'provider', model: 'model/with-slash' },
  })
  release()
  await flush()
  const panel = document.querySelector('[data-selection-translation-view]') as HTMLElement
  expect(panel).not.toBeNull()
  expect(panel.style.width).toBe('320px')
  expect(panel.querySelector('[data-selection-translation]')?.textContent).toBe('Translated selection.')
  const footer = panel.querySelector('[data-selection-translation-footer]')!
  const buttons = [
    ...footer.querySelectorAll('button'),
  ]
  expect(buttons.map(node => node.textContent)).toEqual(['Back', 'Copy'])
  expect(buttons.every(node => node.className.includes('sm'))).toBe(true)
  await clickNode(buttons[1]!)
  expect(copy).toHaveBeenCalledWith('Translated selection.')
  await clickNode(buttons[0]!)
  expect(restoreFocus).toHaveBeenCalled()
  expect(document.querySelector('[data-selection-translation-view]')).toBeNull()
  expect(actions()).toEqual([
    'insertMain',
    'insertSide',
    'translate',
    'rewrite',
  ])
  expect(close).not.toHaveBeenCalled()
})

it('executes the agent fallback on a rendered clue surface, shows the error, and retries the exact same intent', async () => {
  const start = vi.fn().mockRejectedValueOnce(new Error('Another DSH instance is using this conversation.')).mockResolvedValue({})
  setClueSelectionActionStarter(start)
  const close = vi.fn()
  mount(configured({
    customActions: [
      { id: 'custom-test', name: 'Formalize', prompt: 'Use a formal voice.' },
    ],
    rewriteOrder: ['custom-test'],
    autoRun: false,
  }), { onClose: close })
  await click('rewrite')
  const chip = document.querySelector<HTMLButtonElement>('[data-selection-edit-chip="custom-test"]')!
  expect(chip.textContent).toBe('Formalize')
  await clickNode(chip)
  await clickNode(document.querySelector('[data-selection-edit-confirm]')!)
  expect(document.querySelector('[role="alert"]')).not.toBeNull()
  expect(close).not.toHaveBeenCalled()
  const retry = document.querySelector<HTMLButtonElement>('[data-selection-retry]')!
  await clickNode(retry)
  expect(start).toHaveBeenCalledTimes(2)
  expect(start.mock.calls[0]![0]).toEqual(start.mock.calls[1]![0])
  expect(start.mock.calls[0]![0]).toMatchObject({
    target: 'side',
    action: 'custom',
    instruction: 'Use a formal voice.',
    actionLabel: 'Formalize',
    prepareOnly: true,
    selection: base.selection,
  })
  expect(close).toHaveBeenCalledOnce()
})

it.each([
  ['copy', '  exact selection  '],
  ['copyMain', 'example.ts:4-6\nformatted quote'],
  ['copySide', 'example.ts:4-6\nformatted quote'],
])('copies %s without touching a draft or starting a request', async (id, expected) => {
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  })
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const start = vi.fn()
  setClueSelectionActionStarter(start)
  const onInsert = vi.fn()
  const onClose = vi.fn()
  mount(configured({
    menuOrder: ['copySide', 'copy', 'copyMain'],
    disabled: {},
  }), {
    selection: '  exact selection  ',
    reference: { label: 'example.ts', text: 'example.ts:4-6\nformatted quote' },
    onInsert,
    onClose,
  })
  expect(actions()).toEqual(['copySide', 'copy', 'copyMain'])
  await click(id)
  expect(writeText).toHaveBeenCalledExactlyOnceWith(expected)
  expect(onInsert).not.toHaveBeenCalled()
  expect(start).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
  expect(onClose).toHaveBeenCalledOnce()
})

it('keeps a refused quote copy open for retry and falls back to the formatted insert', async () => {
  const writeText = vi.fn().mockRejectedValueOnce(new Error('denied')).mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  })
  const onClose = vi.fn()
  mount(configured({
    menuOrder: ['copyMain'],
    disabled: {},
  }), { insert: 'formatted text', onClose })
  await click('copyMain')
  expect(onClose).not.toHaveBeenCalled()
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('clipboard')
  await clickNode(document.querySelector('[data-selection-retry]')!)
  expect(writeText).toHaveBeenLastCalledWith('formatted text')
  expect(onClose).toHaveBeenCalledOnce()
})

it('inserts to the chosen composer without invoking the action starter', async () => {
  const start = vi.fn(); const insert = vi.fn(async () => true)
  setClueSelectionActionStarter(start)
  const close = vi.fn()
  mount(undefined, { onInsert: insert, onClose: close })
  await click('insertSide')
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({ target: 'side', sessionId: 's', selection: base.selection }))
  expect(start).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
})

it('keeps the popup for a refused insert and offers an explicit retry', async () => {
  const close = vi.fn(); const insert = vi.fn(async () => false)
  mount(undefined, { onInsert: insert, onClose: close })
  await click('insertMain')
  expect(document.querySelector('[role="alert"]')).not.toBeNull()
  expect(close).not.toHaveBeenCalled()
  expect(document.querySelector('[data-selection-retry]')).not.toBeNull()
})

it('honors global/action switches, ordering and disabled quick chips', async () => {
  mount(configured({ enabled: false }))
  expect(document.querySelector('[data-clue-selection-menu]')).toBeNull()
  root!.unmount(); root = undefined
  mount(configured({
    menuOrder: [
      'insertMain',
      'insertSide',
      'rewrite',
      'translate',
    ],
    disabled: { insertMain: true, shorten: true },
    rewriteOrder: [
      'continue',
      'shorten',
      'expand',
      'humanize',
    ],
  }))
  expect(actions()).toEqual(['insertSide', 'rewrite', 'translate'])
  await click('rewrite')
  expect([
    ...document.querySelectorAll('[data-selection-edit-chip]'),
  ].map(node => node.getAttribute('data-selection-edit-chip')))
    .toEqual(['continue', 'expand', 'humanize'])
})

it.each([
  { comment: true },
  { writable: false },
])('never offers edit for a protected surface %j', (props) => {
  mount(undefined, props)
  expect(actions()).toEqual(['insertMain', 'insertSide', 'translate'])
})

it('anchors above the selection when room exists and below multi-line top selections', () => {
  Object.defineProperty(window, 'innerHeight', { value: 768, configurable: true })
  mount(undefined, { left: 180, top: 40, bottom: 220 })
  let menu = document.querySelector<HTMLElement>('[data-clue-selection-menu]')!
  expect(menu.style.top).toBe('220px')
  expect(menu.getAttribute('data-selection-placement')).toBe('below')
  root!.unmount(); root = undefined
  mount(undefined, { left: 180, top: 320, bottom: 520 })
  menu = document.querySelector<HTMLElement>('[data-clue-selection-menu]')!
  expect(menu.style.top).toBe('320px')
  expect(menu.getAttribute('data-selection-placement')).toBe('above')
  root!.unmount(); root = undefined
  mount(undefined, { left: 180, top: 10, bottom: 750 })
  menu = document.querySelector<HTMLElement>('[data-clue-selection-menu]')!
  expect(Number.parseFloat(menu.style.top)).toBeGreaterThanOrEqual(8)
  expect(menu.getAttribute('data-selection-placement')).toBe('below')
})
