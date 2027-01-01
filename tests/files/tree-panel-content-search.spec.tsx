import type { ComponentProps } from 'react'
import type { Root } from 'react-dom/client'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
/**
 * The Files panel's file-content search mode (issue #1498):
 * - file-name search stays the default and keeps its exact call contract;
 * - the segmented mode switch asks the Host for content matches, renders
 *   grouped files with line numbers/previews, and a result click opens the
 *   file at the matching line;
 * - changing the query, parking/hiding the panel and unmounting abort the
 *   in-flight content request;
 * - result truncation and a missing-engine failure are surfaced.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { TreePanel } from '../../src/client/explorer/tree-panel.tsx'
import { setupReactAct } from '../test-utils.ts'

setupReactAct()

beforeAll(() => {
  Object.defineProperty(window.navigator, 'language', { value: 'en-US', configurable: true })
})

interface ContentResult {
  files: { path: string, lines: { line: number, text: string }[] }[]
  truncated: boolean
}

const { fsTrees, fsSearch, fsSearchContent } = vi.hoisted(() => ({
  fsTrees: vi.fn(async (_scope: unknown, paths: readonly string[]) => ({
    levels: paths.map(path => ({
      path,
      entries: [
        { name: 'a.ts', path: `${path}/a.ts`, isDir: false },
      ],
      truncated: false,
    })),
  })),
  fsSearch: vi.fn(async (
    _scope: unknown,
    _query: string,
    _exclude?: readonly string[],
    _signal?: AbortSignal,
  ): Promise<{ matches: string[], dirs: string[], truncated: boolean }> => ({
    matches: ['src/a.ts'],
    dirs: [],
    truncated: false,
  })),
  fsSearchContent: vi.fn(async (
    _scope: unknown,
    _query: string,
    _exclude?: readonly string[],
    _signal?: AbortSignal,
  ): Promise<ContentResult> => ({
    files: [
      {
        path: 'src/a.ts',
        lines: [
          { line: 12, text: 'const missing = findCredential()' },
          { line: 30, text: 'return missing' },
        ],
      },
    ],
    truncated: false,
  })),
}))

vi.mock('../../src/client/shell/api.ts', () => ({
  api: {
    fsTrees,
    fsSearch,
    fsSearchContent,
    gitStatus: async () => ({ isRepo: false, entries: [] }),
  },
  downloadUrl: () => '/sidebar/file',
  isOutsideWorkspaceMessage: () => false,
}))

interface Harness {
  container: HTMLDivElement
  rerender: (overrides: Partial<ComponentProps<typeof TreePanel>>) => void
  unmount: () => void
}

function mountPanel(overrides: Partial<ComponentProps<typeof TreePanel>> = {}): Harness {
  const container = document.createElement('div')
  document.body.append(container)
  const root: Root = createRoot(container)
  const base: ComponentProps<typeof TreePanel> = {
    sessionId: 's1',
    cwd: '/tmp',
    expanded: [],
    revealed: [],
    onToggle: () => {},
    onOpenFile: () => {},
    onReferenceFile: () => {},
    visible: true,
    ...overrides,
  }
  act(() => { root.render(createElement(TreePanel, base)) })
  let unmounted = false
  return {
    container,
    rerender: (next) => {
      act(() => {
        root.render(createElement(TreePanel, {
          ...base,
          ...next,
        }))
      })
    },
    unmount: () => {
      if (unmounted)
        return
      unmounted = true
      act(() => { root.unmount() })
      container.remove()
    },
  }
}

/** Type a query through React and let the 300ms debounce elapse. */
async function search(container: HTMLElement, query: string): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('input[class*="editorSearchInput"]')!
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(input, query)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => { await new Promise<void>((resolve) => { window.setTimeout(resolve, 350) }) })
}

/** Click the segmented mode tab whose visible label matches. */
async function switchMode(container: HTMLElement, label: string): Promise<void> {
  const tabs = [
    ...container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  ]
  const tab = tabs.find(tab => tab.textContent?.includes(label))
  if (tab === undefined)
    throw new Error(`search mode tab "${label}" not found`)
  await act(async () => {
    tab.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  await act(async () => { await new Promise<void>((resolve) => { window.setTimeout(resolve, 350) }) })
}

function resultsBody(container: HTMLElement): HTMLElement {
  const bodies = [
    ...container.querySelectorAll<HTMLElement>('div[class*="explorerBody"]'),
  ]
  const body = bodies.find(el => el.querySelector('[class*="explorerName"]') === null)
  if (body === undefined)
    throw new Error('results body not mounted')
  return body
}

function contentRows(container: HTMLElement): HTMLButtonElement[] {
  return [
    ...container.querySelectorAll<HTMLButtonElement>('[data-dsh-content-match="true"]'),
  ]
}

function defaultContentResult(): ContentResult {
  return {
    files: [
      {
        path: 'src/a.ts',
        lines: [
          { line: 12, text: 'const missing = findCredential()' },
          { line: 30, text: 'return missing' },
        ],
      },
    ],
    truncated: false,
  }
}

let harness: Harness | undefined

afterEach(() => {
  harness?.unmount()
  harness = undefined
  document.body.innerHTML = ''
  fsTrees.mockClear()
  fsSearch.mockReset()
  fsSearch.mockImplementation(async () => ({
    matches: ['src/a.ts'],
    dirs: [],
    truncated: false,
  }))
  fsSearchContent.mockReset()
  fsSearchContent.mockImplementation(async () => defaultContentResult())
})

describe('files panel content-search mode', () => {
  it('keeps file-name search as the default and switches to content search without losing the query', async () => {
    harness = mountPanel()
    await act(async () => {})
    const tabs = [
      ...harness.container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    ]
    expect(tabs.map(tab => tab.textContent)).toEqual(['File names', 'File contents'])
    expect(harness.container.querySelector<HTMLInputElement>('input[class*="editorSearchInput"]')!.placeholder)
      .toBe('Search files by name…')

    await search(harness.container, 'missing')
    expect(fsSearch).toHaveBeenCalledTimes(1)
    expect(fsSearch.mock.calls[0]![1]).toBe('missing')
    expect(fsSearchContent).not.toHaveBeenCalled()
    expect(resultsBody(harness.container).textContent).toContain('src/a.ts')

    await switchMode(harness.container, 'File contents')
    expect(fsSearch).toHaveBeenCalledTimes(1)
    expect(fsSearchContent).toHaveBeenCalledTimes(1)
    const [
      scope,
      query,
      exclude,
      signal,
    ] = fsSearchContent.mock.calls[0]!
    expect(scope).toEqual({ sessionId: 's1', cwd: '/tmp' })
    expect(query).toBe('missing')
    expect(exclude).toBeUndefined()
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(harness.container.querySelector<HTMLInputElement>('input[class*="editorSearchInput"]')!.placeholder)
      .toBe('Search file contents…')

    const rows = contentRows(harness.container)
    expect(rows).toHaveLength(2)
    expect(rows[0]!.textContent).toContain('12')
    expect(rows[0]!.textContent).toContain('const missing = findCredential()')
    expect(resultsBody(harness.container).textContent).toContain('src/a.ts')
  })

  it('opens a matching line at its file and line number', async () => {
    const onOpenFile = vi.fn()
    const onOpenFileAtLine = vi.fn()
    harness = mountPanel({ onOpenFile, onOpenFileAtLine })
    await act(async () => {})
    await switchMode(harness.container, 'File contents')
    await search(harness.container, 'missing')
    const rows = contentRows(harness.container)
    await act(async () => {
      rows[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(onOpenFileAtLine).toHaveBeenCalledWith('/tmp/src/a.ts', 30)
    expect(onOpenFile).not.toHaveBeenCalled()
    // The result list stays up so another match can be opened immediately.
    expect(resultsBody(harness.container).hasAttribute('hidden')).toBe(false)
  })

  it('falls back to the supplied file open when no line-aware opener exists', async () => {
    const onOpenFile = vi.fn()
    const mounted = mountPanel({ onOpenFile })
    harness = mounted
    await act(async () => {})
    await switchMode(mounted.container, 'File contents')
    await search(mounted.container, 'missing')
    await act(async () => {
      contentRows(mounted.container)[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(onOpenFile).toHaveBeenCalledWith('/tmp/src/a.ts')
  })

  it('aborts the in-flight content search when the query changes, the panel is hidden or it unmounts', async () => {
    const signals: AbortSignal[] = []
    fsSearchContent.mockImplementation((
      _scope: unknown,
      _query: string,
      _exclude?: readonly string[],
      signal?: AbortSignal,
    ) => {
      if (signal !== undefined)
        signals.push(signal)
      return new Promise<ContentResult>(() => {})
    })
    harness = mountPanel()
    await act(async () => {})
    await switchMode(harness.container, 'File contents')
    await search(harness.container, 'first')
    expect(fsSearchContent).toHaveBeenCalledTimes(1)
    expect(signals[0]!.aborted).toBe(false)

    await search(harness.container, 'second')
    expect(fsSearchContent).toHaveBeenCalledTimes(2)
    expect(signals[0]!.aborted).toBe(true)
    expect(signals[1]!.aborted).toBe(false)

    harness.rerender({ visible: false })
    await act(async () => {})
    expect(signals[1]!.aborted).toBe(true)

    // Hidden panels do not start a new search until they are visible again.
    await search(harness.container, 'third')
    expect(fsSearchContent).toHaveBeenCalledTimes(2)

    harness.rerender({ visible: true })
    await act(async () => { await new Promise<void>((resolve) => { window.setTimeout(resolve, 350) }) })
    expect(fsSearchContent).toHaveBeenCalledTimes(3)
    const last = signals[2]!
    harness.unmount()
    expect(last.aborted).toBe(true)
    harness = undefined
  })

  it('surfaces truncation and a localized missing-engine failure', async () => {
    fsSearchContent.mockResolvedValueOnce({
      files: [
        {
          path: 'src/a.ts',
          lines: [
            { line: 1, text: 'x' },
          ],
        },
      ],
      truncated: true,
    })
    harness = mountPanel()
    await act(async () => {})
    await switchMode(harness.container, 'File contents')
    await search(harness.container, 'x')
    expect(resultsBody(harness.container).textContent).toContain('Too many results')

    fsSearchContent.mockReset()
    fsSearchContent.mockRejectedValue(Object.assign(new Error('no working rg binary'), { code: 'unavailable' }))
    await search(harness.container, 'y')
    expect(resultsBody(harness.container).textContent).toContain('File content search is unavailable: no working rg binary')
  })
})
