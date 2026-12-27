import type { ComponentProps } from 'react'
import type { Root } from 'react-dom/client'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
/**
 * Search result rows reuse FileTree's portal context menu (issue #1266):
 * - right-clicking a file or directory hit opens the same menu addressed to
 *   the resolved absolute path;
 * - inline editor actions (`rename`, `new-file`, `new-folder`) un-park the
 *   tree and expand the target/parent directory so the editor is visible;
 * - deleting a hit from the menu refreshes the search results and forwards
 *   `onPathDeleted`.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { TreePanel } from '../../src/client/explorer/tree-panel.tsx'

import { setupReactAct } from '../test-utils.ts'

setupReactAct()

beforeAll(() => {
  Object.defineProperty(window.navigator, 'language', { value: 'en-US', configurable: true })
})

const { fsTrees, fsSearch, fsRemove } = vi.hoisted(() => ({
  fsTrees: vi.fn(async (_scope: unknown, paths: readonly string[]) => ({
    levels: paths.map(path => ({
      path,
      entries: path === '/tmp'
        ? [
            { name: 'src', path: '/tmp/src', isDir: true },
            { name: 'a.ts', path: '/tmp/a.ts', isDir: false },
          ]
        : [
            { name: 'nested.ts', path: `${path}/nested.ts`, isDir: false },
          ],
      truncated: false,
    })),
  })),
  fsSearch: vi.fn(async () => ({
    matches: ['src', 'src/nested.ts', 'a.ts'],
    dirs: ['src'],
    truncated: false,
  })),
  fsRemove: vi.fn(async (_scope: unknown, path: string) => ({ path })),
}))

vi.mock('../../src/client/shell/api.ts', () => ({
  api: {
    fsTrees,
    fsSearch,
    fsRemove,
    gitStatus: async () => ({ isRepo: false, entries: [] }),
  },
  downloadUrl: () => '/sidebar/file',
  isOutsideWorkspaceMessage: () => false,
}))

interface Harness {
  container: HTMLDivElement
  unmount: () => void
}

function mountPanel(overrides: Partial<ComponentProps<typeof TreePanel>> = {}): Harness {
  const container = document.createElement('div')
  document.body.append(container)
  const root: Root = createRoot(container)
  act(() => {
    root.render(createElement(TreePanel, {
      sessionId: 's1',
      cwd: '/tmp',
      expanded: [],
      revealed: [],
      onToggle: () => {},
      onOpenFile: () => {},
      onReferenceFile: () => {},
      ...overrides,
    }))
  })
  return {
    container,
    unmount: () => { act(() => { root.unmount() }); container.remove() },
  }
}

async function search(container: HTMLElement, query: string): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('input[class*="editorSearchInput"]')!
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(input, query)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => { await new Promise<void>((resolve) => { window.setTimeout(resolve, 350) }) })
}

function findResultRow(container: HTMLElement, text: string): HTMLButtonElement {
  const row = [
...container.querySelectorAll<HTMLButtonElement>('button[class*="editorSearchResult"]'),
]
    .find(el => el.textContent === text)
  if (row === undefined)
    throw new Error(`search result row not found: ${text}`)
  return row
}

function findMenuItem(label: string): HTMLElement {
  const item = [
...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'),
]
    .find(el => el.textContent?.trim() === label)
  if (item === undefined)
    throw new Error(`menu item not found: ${label}`)
  return item
}

async function rightClick(target: HTMLElement): Promise<void> {
  await act(async () => {
    target.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 120,
      clientY: 80,
    }))
  })
}

let harness: Harness | undefined
afterEach(() => {
  harness?.unmount()
  harness = undefined
  document.body.innerHTML = ''
  fsTrees.mockClear()
  fsSearch.mockClear()
  fsRemove.mockClear()
})

describe('treePanel search result context menu (#1266)', () => {
  it('opens file actions for a file search result row', async () => {
    harness = mountPanel()
    await act(async () => {})
    await search(harness.container, 'a')

    await rightClick(findResultRow(harness.container, 'a.ts'))

    const labels = [
...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'),
]
      .map(el => el.textContent?.trim())
    expect(labels).toContain('Download')
    expect(labels).toContain('Copy relative path')
    expect(labels).toContain('Rename')
    expect(labels).toContain('Delete')
    expect(labels).not.toContain('New folder')
  })

  it('opens directory actions for a directory search result row', async () => {
    harness = mountPanel()
    await act(async () => {})
    await search(harness.container, 'src')

    await rightClick(findResultRow(harness.container, 'src'))

    const labels = [
...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'),
]
      .map(el => el.textContent?.trim())
    expect(labels).toContain('New folder')
    expect(labels).toContain('New file')
    expect(labels).toContain('Upload here')
    expect(labels).not.toContain('Download')
  })

  it('reveals the parent directory and clears search when renaming from a file hit', async () => {
    const onToggle = vi.fn()
    harness = mountPanel({ onToggle })
    await act(async () => {})
    await search(harness.container, 'nested')

    await rightClick(findResultRow(harness.container, 'src/nested.ts'))
    await act(async () => {
      findMenuItem('Rename').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    expect(onToggle).toHaveBeenCalledWith('/tmp/src')
    expect(harness.container.querySelector<HTMLInputElement>('input[class*="editorSearchInput"]')!.value).toBe('')
  })

  it('reveals the hit directory and clears search when creating a file from a directory hit', async () => {
    const onToggle = vi.fn()
    harness = mountPanel({ onToggle })
    await act(async () => {})
    await search(harness.container, 'src')

    await rightClick(findResultRow(harness.container, 'src'))
    await act(async () => {
      findMenuItem('New file').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    expect(onToggle).toHaveBeenCalledWith('/tmp/src')
    expect(harness.container.querySelector<HTMLInputElement>('input[class*="editorSearchInput"]')!.value).toBe('')
  })

  it('deletes a search result hit, forwards onPathDeleted, and refreshes search results', async () => {
    const onPathDeleted = vi.fn()
    harness = mountPanel({ onPathDeleted })
    await act(async () => {})
    await search(harness.container, 'a')
    expect(fsSearch).toHaveBeenCalledTimes(1)

    await rightClick(findResultRow(harness.container, 'a.ts'))
    await act(async () => {
      findMenuItem('Delete').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    const confirmBtn = [
...document.body.querySelectorAll<HTMLButtonElement>('button'),
]
      .find(el => el.textContent?.trim() === 'Delete')
    expect(confirmBtn).toBeDefined()
    expect(document.body.textContent).toContain('a.ts')

    await act(async () => {
      confirmBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await Promise.resolve()
      await Promise.resolve()
    })
    // Wait for debounced search refresh triggered by deletion.
    await act(async () => { await new Promise<void>((resolve) => { window.setTimeout(resolve, 350) }) })

    expect(fsRemove).toHaveBeenCalledWith({ sessionId: 's1', cwd: '/tmp' }, '/tmp/a.ts')
    expect(onPathDeleted).toHaveBeenCalledWith('/tmp/a.ts', false)
    expect(fsSearch).toHaveBeenCalledTimes(2)
  })
})
