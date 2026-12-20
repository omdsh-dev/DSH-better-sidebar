import type { RenderedRoot } from '../test-utils.ts'
import { createElement, createRef } from 'react'
import { act } from 'react-dom/test-utils'
/** SearchField contract: one 32px field, caller-owned input semantics. */
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { SearchField } from '../../src/client/ui/search-field.tsx'
import { renderRoot, setupReactAct } from '../test-utils.ts'

setupReactAct()
let view: RenderedRoot | undefined
afterEach(() => { view?.unmount(); document.body.replaceChildren() })

it('keeps native input props, the ref and the trailing actions', () => {
  const ref = createRef<HTMLInputElement>()
  const onChange = vi.fn()
  const onKeyDown = vi.fn()
  view = renderRoot(createElement(SearchField, {
    ref,
    'value': 'draft',
    'placeholder': 'Search resources',
    'aria-label': 'Search resources',
    onChange,
    onKeyDown,
    'trailing': createElement('button', { 'type': 'button', 'data-action': 'clear' }, 'x'),
  }))
  const root = view.container.querySelector<HTMLElement>('[role="search"]')!
  const input = root.querySelector('input')!
  expect(input.value).toBe('draft')
  expect(input.placeholder).toBe('Search resources')
  expect(input.getAttribute('aria-label')).toBe('Search resources')
  expect(ref.current).toBe(input)
  expect(root.querySelector('[data-action="clear"]')).not.toBeNull()
  act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
  expect(onKeyDown).toHaveBeenCalledOnce()
})

it('lets the caller replace the leading glyph', () => {
  view = renderRoot(createElement(SearchField, {
    'aria-label': 'Find',
    'icon': createElement('span', { 'data-glyph': 'custom' }),
  }))
  expect(view.container.querySelector('[data-glyph="custom"]')).not.toBeNull()
  expect(view.container.querySelector('svg')).toBeNull()
})

it('renders a built-in xs clear button when onClear is provided and value is non-empty', () => {
  const onClear = vi.fn()
  view = renderRoot(createElement(SearchField, {
    'value': '',
    'onChange': () => {},
    onClear,
    'clearLabel': 'Clear search',
    'aria-label': 'Search',
    'trailing': createElement('button', { 'type': 'button', 'data-action': 'submit' }, 'Go'),
  }))
  expect(view.container.querySelector('button[aria-label="Clear search"]')).toBeNull()
  expect(view.container.querySelector('[data-action="submit"]')).not.toBeNull()

  view.rerender(createElement(SearchField, {
    'value': 'query',
    'onChange': () => {},
    onClear,
    'clearLabel': 'Clear search',
    'aria-label': 'Search',
    'trailing': createElement('button', { 'type': 'button', 'data-action': 'submit' }, 'Go'),
  }))
  const clearBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]')!
  expect(clearBtn).not.toBeNull()
  expect(clearBtn.dataset.size).toBe('xs')
  expect(view.container.querySelector('[data-action="submit"]')).not.toBeNull()
  act(() => { clearBtn.click() })
  expect(onClear).toHaveBeenCalledOnce()
})
