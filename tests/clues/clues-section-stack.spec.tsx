/** Three sections resize adjacent open neighbors, even across a collapsed pane. */
// @vitest-environment jsdom
import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
import { expect, it, vi } from 'vitest'
import { WorkbenchStack } from '../../src/client/ui/workbench-stack.tsx'
import { renderRoot, setupReactAct } from '../test-utils.ts'

setupReactAct()

it('resizes a pair without moving the third or unmounting it when collapsed', () => {
  const commit = vi.fn()
  const sections = ['first', 'second', 'third'].map(id => ({
    id,
    title: id,
    open: true,
    weight: 1,
    content: createElement('input', { 'aria-label': id, 'defaultValue': id }),
  }))
  const view = renderRoot(createElement(WorkbenchStack, { sections, onResize: commit }))
  try {
    const separators = () => Array.from(view.container.querySelectorAll<HTMLElement>('[role="separator"]'))
    const press = (node: HTMLElement, key: string) => {
      act(() => { node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })) })
    }
    expect(separators()).toHaveLength(2)
    press(separators()[0]!, 'End')
    const firstResize = commit.mock.calls.at(-1)?.[0]
    expect(firstResize.first).toBeCloseTo(2)
    expect(firstResize.second).toBeCloseTo(0)
    expect(firstResize.third).toBe(1)
    const input = view.container.querySelector<HTMLInputElement>('[aria-label="second"]')!
    input.value = 'retained draft'
    view.rerender(createElement(WorkbenchStack, {
      sections: sections.map(section => section.id === 'second'
        ? { ...section, open: false }
        : section),
      onResize: commit,
    }))
    expect(separators()).toHaveLength(1)
    expect(separators()[0]!.getAttribute('aria-label')).toBe('first / third')
    press(separators()[0]!, 'Home')
    const secondResize = commit.mock.calls.at(-1)?.[0]
    expect(secondResize.first).toBeCloseTo(0)
    expect(secondResize.second).toBe(firstResize.second)
    expect(secondResize.third).toBeCloseTo(3)
    view.rerender(createElement(WorkbenchStack, { sections, onResize: commit }))
    expect(view.container.querySelector<HTMLInputElement>('[aria-label="second"]')).toBe(input)
    expect(input.value).toBe('retained draft')
    expect(separators()).toHaveLength(2)
  }
  finally { view.unmount() }
})

it('keeps a content-sized pane out of the flex weights and adjacent sashes', () => {
  const commit = vi.fn()
  const sections = [
    {
      id: 'first',
      title: 'first',
      open: true,
      weight: 2,
      content: createElement('input', { 'aria-label': 'first' }),
    },
    {
      id: 'middle',
      title: 'middle',
      open: true,
      weight: 1,
      sizing: 'content' as const,
      content: createElement('input', { 'aria-label': 'middle' }),
    },
    {
      id: 'third',
      title: 'third',
      open: true,
      weight: 1,
      content: createElement('input', { 'aria-label': 'third' }),
    },
  ]
  const view = renderRoot(createElement(WorkbenchStack, { sections, onResize: commit }))
  try {
    expect(view.container.querySelectorAll('[role="separator"]')).toHaveLength(0)
    const firstPane = view.container.querySelector<HTMLElement>('[data-sizing="flex"]')!
    const middlePane = view.container.querySelector<HTMLElement>('[data-sizing="content"]')!
    const thirdPane = view.container.querySelectorAll<HTMLElement>('[data-sizing="flex"]')[1]!
    expect(firstPane.style.flexGrow).toBe('2')
    expect(middlePane.style.flexGrow).toBe('')
    expect(thirdPane.style.flexGrow).toBe('1')
    view.rerender(createElement(WorkbenchStack, {
      sections: sections.map(section => section.id === 'middle'
        ? { ...section, open: false }
        : section),
      onResize: commit,
    }))
    const separators = view.container.querySelectorAll<HTMLElement>('[role="separator"]')
    expect(separators).toHaveLength(1)
    expect(separators[0]!.getAttribute('aria-label')).toBe('first / third')
  }
  finally { view.unmount() }
})
