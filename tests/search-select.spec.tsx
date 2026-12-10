/**
 * Shared filtering dropdown (SearchSelect).
 *
 * Contract:
 * - Closed, the control reads as the current choice — the same contract a
 *   native select has — and carries that row's tooltip.
 * - Focusing opens the SAME option list (`emptyLabel` first when given), and
 *   every keystroke narrows it by label OR raw value, so a branch reads
 *   "topic" while its value is "refs/heads/topic" and either one finds it.
 * - Typing never commits a free-form value: the callers feed git, where an
 *   invented ref or identity is an error. Only a listed, enabled row commits.
 * - ArrowDown/ArrowUp move the highlight, Enter commits it, Escape closes
 *   without a change, and a query with no hits says so instead of showing an
 *   empty menu.
 */
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
import { SearchSelect } from '../src/client/changes/SearchSelect.tsx'
import { t } from '../src/client/locales.ts'
import { renderRoot, setupReactAct, type RenderedRoot } from './test-utils.ts'

setupReactAct()
let view: RenderedRoot | undefined
afterEach(() => { view?.unmount() })

const options = [
  { value: 'refs/heads/main', label: 'main' },
  { value: 'refs/heads/topic', label: 'topic' },
  { value: 'refs/heads/gone', label: 'gone', disabled: true },
]
const field = (): HTMLInputElement => view!.container.querySelector<HTMLInputElement>('input[role="combobox"]')!
// The list is portalled to the body, so rows are read from the document.
const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[role="option"]')]
const labels = (): string[] => rows().map(row => row.textContent ?? '')
const open = async (): Promise<void> => { await act(async () => { field().focus() }) }
/** React reads the native setter plus an input event as a real change. */
const type = async (text: string): Promise<void> => {
  await act(async () => {
    field().focus()
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(field(), text)
    field().dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const key = async (name: string): Promise<void> => {
  await act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })) })
}

it('reads as the current choice while closed and lists every row when opened', async () => {
  const onChange = vi.fn()
  view = renderRoot(createElement(SearchSelect, { value: 'refs/heads/main', options, onChange, ariaLabel: 'Branch', emptyLabel: 'All branches' }))
  expect(field().value).toBe('main')
  expect(field().getAttribute('title')).toBe('main')
  expect(field().getAttribute('aria-expanded')).toBe('false')
  expect(rows()).toEqual([])
  await open()
  expect(field().getAttribute('aria-expanded')).toBe('true')
  expect(labels()).toEqual(['All branches', 'main', 'topic', 'gone'])
  // The open list keeps the current selection as its placeholder, so the
  // reader does not lose sight of what is chosen while typing.
  expect(field().getAttribute('placeholder')).toBe('main')
  expect(onChange).not.toHaveBeenCalled()
})

it('narrows by label or by raw value', async () => {
  view = renderRoot(createElement(SearchSelect, { value: 'refs/heads/main', options, onChange: () => {}, ariaLabel: 'Branch', emptyLabel: 'All branches' }))
  await type('top')
  expect(labels()).toEqual(['topic'])
  await type('refs/heads/main')
  expect(labels()).toEqual(['main'])
  await type('TO')
  expect(labels()).toEqual(['topic'])
})

it('commits the highlighted row with the keyboard and closes', async () => {
  const onChange = vi.fn()
  view = renderRoot(createElement(SearchSelect, { value: 'refs/heads/main', options, onChange, ariaLabel: 'Branch', emptyLabel: 'All branches' }))
  await open()
  // Opening highlights the current row; one step down is "topic".
  await key('ArrowDown')
  expect(rows()[2]!.getAttribute('data-active')).toBe('true')
  await key('Enter')
  expect(onChange).toHaveBeenCalledExactlyOnceWith('refs/heads/topic')
  expect(field().getAttribute('aria-expanded')).toBe('false')
  // Controlled: the closed control shows whatever the caller commits next.
  view.rerender(createElement(SearchSelect, { value: 'refs/heads/topic', options, onChange, ariaLabel: 'Branch', emptyLabel: 'All branches' }))
  expect(field().value).toBe('topic')
})

it('closes on Escape without committing the typed text', async () => {
  const onChange = vi.fn()
  view = renderRoot(createElement(SearchSelect, { value: 'refs/heads/main', options, onChange, ariaLabel: 'Branch' }))
  await type('top')
  await key('Escape')
  expect(onChange).not.toHaveBeenCalled()
  expect(rows()).toEqual([])
  expect(field().value).toBe('main')
})

it('never commits a disabled or absent row', async () => {
  const onChange = vi.fn()
  view = renderRoot(createElement(SearchSelect, { value: 'refs/heads/main', options, onChange, ariaLabel: 'Branch' }))
  await open()
  await act(async () => { rows().find(row => row.textContent === 'gone')!.click() })
  expect(onChange).not.toHaveBeenCalled()
  // A query with no hit says so and still commits nothing.
  await type('nothing-matches')
  expect(labels()).toEqual([])
  expect(document.body.textContent).toContain(t('filterNoMatch'))
  await key('Enter')
  expect(onChange).not.toHaveBeenCalled()
})

it('commits on the press, so a host that steals focus cannot eat the choice', async () => {
  // The host pane moves focus on mousedown; if the choice waited for `click`,
  // our blur handler would unmount the row first and the value would be lost.
  const onChange = vi.fn()
  view = renderRoot(createElement(SearchSelect, { value: 'refs/heads/main', options, onChange, ariaLabel: 'Branch' }))
  await open()
  const row = rows().find(node => node.textContent === 'topic')!
  await act(async () => { row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })) })
  expect(onChange).toHaveBeenCalledExactlyOnceWith('refs/heads/topic')
  // The row is gone by now, so the browser's click cannot commit again.
  await act(async () => { row.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  expect(onChange).toHaveBeenCalledTimes(1)
})

it('keeps the list open while it is being scrolled, and closes on a scroll elsewhere', async () => {
  // The list scrolls itself for long branch / author / root lists; the
  // document-level capture listener must not read that as "the page moved".
  view = renderRoot(createElement(SearchSelect, { value: '', options, onChange: () => {}, ariaLabel: 'Branch', emptyLabel: 'All branches' }))
  await open()
  const list = document.querySelector<HTMLElement>('[role="listbox"]')!
  await act(async () => { list.dispatchEvent(new Event('scroll')) })
  expect(document.querySelector('[role="listbox"]')).not.toBeNull()
  expect(field().getAttribute('aria-expanded')).toBe('true')
  // Any other scroll invalidates the (fixed) anchor and closes the list.
  await act(async () => { document.documentElement.dispatchEvent(new Event('scroll')) })
  expect(document.querySelector('[role="listbox"]')).toBeNull()
  expect(field().getAttribute('aria-expanded')).toBe('false')
})

it('offers the empty row only when the caller labels it', async () => {
  view = renderRoot(createElement(SearchSelect, { value: 'refs/heads/main', options, onChange: () => {}, ariaLabel: 'Branch' }))
  await open()
  expect(labels()).toEqual(['main', 'topic', 'gone'])
})
