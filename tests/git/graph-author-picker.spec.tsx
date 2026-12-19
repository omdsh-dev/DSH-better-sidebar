import type { RenderedRoot } from '../test-utils.ts'
import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { GraphAuthorPicker } from '../../src/client/changes/graph-author-picker.tsx'
import { t } from '../../src/client/locales/index.ts'
import { renderRoot, setupReactAct } from '../test-utils.ts'

setupReactAct()
let view: RenderedRoot | undefined
afterEach(() => {
  view?.unmount()
  view = undefined
  document.body.innerHTML = ''
})

const authors = [
  { name: 'Ada Lovelace', email: 'ada@example.test' },
  { name: 'Grace Hopper', email: 'grace@example.test' },
]
const trigger = (): HTMLButtonElement => view!.container.querySelector<HTMLButtonElement>('[data-graph-author-trigger]')!
const dialog = (): HTMLElement | null => document.body.querySelector<HTMLElement>(`[role="dialog"][aria-label="${t('graphAuthorFilter')}"]`)
function optionLabels(): string[] {
  return [
    ...(dialog()?.querySelectorAll('label') ?? []),
  ].map(node => node.textContent ?? '')
}
async function openPicker(): Promise<void> { await act(async () => { trigger().click() }) }
async function search(text: string): Promise<void> {
  await act(async () => {
    const field = dialog()!.querySelector<HTMLInputElement>('input[type="text"]')!
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(field, text)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function choose(label: string): Promise<void> {
  await act(async () => {
    const row = [
      ...dialog()!.querySelectorAll('label'),
    ].find(node => node.textContent === label)!
    row.querySelector<HTMLInputElement>('input')!.click()
  })
}
async function confirm(): Promise<void> {
  await act(async () => {
    [
      ...dialog()!.querySelectorAll('button'),
    ].find(node => node.textContent === t('confirm'))!.click()
  })
}

it('lists every author identity, filters by name or address, and applies on confirm', async () => {
  const onChange = vi.fn()
  view = renderRoot(createElement(GraphAuthorPicker, { authors, value: '', onChange }))
  expect(trigger().textContent).toBe(t('graphAllAuthors'))
  expect(trigger().getAttribute('aria-expanded')).toBe('false')
  await openPicker()
  expect(trigger().getAttribute('aria-expanded')).toBe('true')
  expect(optionLabels()).toEqual([
    t('graphAllAuthors'),
    'Ada Lovelace <ada@example.test>',
    'Grace Hopper <grace@example.test>',
  ])
  await search('grace@')
  expect(optionLabels()).toEqual([
    t('graphAllAuthors'),
    'Grace Hopper <grace@example.test>',
  ])
  await search('ADA')
  expect(optionLabels()).toEqual([
    t('graphAllAuthors'),
    'Ada Lovelace <ada@example.test>',
  ])
  await search('')
  expect(optionLabels()).toHaveLength(3)
  await choose('Ada Lovelace <ada@example.test>')
  expect(onChange).not.toHaveBeenCalled()
  await confirm()
  expect(onChange).toHaveBeenCalledExactlyOnceWith('Ada Lovelace <ada@example.test>')
  expect(dialog()).toBeNull()
})

it('returns to every author and shows a selected identity that left the inventory', async () => {
  const onChange = vi.fn()
  view = renderRoot(createElement(GraphAuthorPicker, { authors, value: 'Grace Hopper <grace@example.test>', onChange }))
  expect(trigger().textContent).toBe('Grace Hopper')
  expect(trigger().getAttribute('title')).toBe('Grace Hopper <grace@example.test>')
  await openPicker()
  await choose(t('graphAllAuthors'))
  await confirm()
  expect(onChange).toHaveBeenCalledExactlyOnceWith('')

  view.unmount()
  view = renderRoot(createElement(GraphAuthorPicker, {
    authors: [authors[0]!],
    value: 'Grace Hopper <grace@example.test>',
    onChange: () => {},
  }))
  // The checked-out branch narrowed and no longer lists Grace: the selection
  // stays readable and selectable instead of collapsing to an empty label.
  expect(trigger().textContent).toBe('Grace Hopper <grace@example.test>')
  await openPicker()
  expect(optionLabels()).toContain('Grace Hopper <grace@example.test>')
  const checked = [
    ...dialog()!.querySelectorAll<HTMLInputElement>('label'),
  ]
    .filter(row => row.querySelector<HTMLInputElement>('input')!.checked)
    .map(row => row.textContent)
  expect(checked).toEqual(['Grace Hopper <grace@example.test>'])
})

it('shows a no-match message without inventing an identity and closes on Escape', async () => {
  const onChange = vi.fn()
  view = renderRoot(createElement(GraphAuthorPicker, { authors, value: '', onChange }))
  await openPicker()
  await search('nobody@elsewhere')
  expect(optionLabels()).toEqual([
    t('graphAllAuthors'),
  ])
  expect(dialog()!.textContent).toContain(t('filterNoMatch'))
  await confirm()
  expect(onChange).toHaveBeenCalledExactlyOnceWith('')
  await openPicker()
  await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(dialog()).toBeNull()
  expect(trigger().getAttribute('aria-expanded')).toBe('false')
})
