import type { Root } from 'react-dom/client'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
/**
 * "Show in folder" reveal scrolling: the tree body is the ONLY thing that
 * may scroll. The reveal used native scrollIntoView, which scrolls every
 * scrollable ancestor — and the clipping fixed panel host
 * ([data-dsh-panel-host], overflow hidden at the time) is still
 * programmatically scrollable, so a deep reveal shifted the whole panel,
 * tab bar included, out of the viewport (reported on DSH 0.1.2-alpha.1).
 * The regression guard: body.scrollTo receives the centered, clamped
 * target; row.scrollIntoView is never called.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { FileTree } from '../../src/client/explorer/file-tree.tsx'

import { setupReactAct } from '../test-utils.ts'

setupReactAct()

// jsdom defines no scrollIntoView; counting calls needs a real function.
const scrollIntoView = vi.fn()
beforeAll(() => {
  ;(Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = scrollIntoView
})
afterEach(() => { scrollIntoView.mockClear() })

vi.mock('../../src/client/shell/api.ts', () => ({
  api: {
    fsTrees: async (_scope: unknown, paths: readonly string[]) => ({
      levels: paths.map(path => ({
        path,
        entries: [
          { name: 'src', path: '/tmp/src', isDir: true },
          { name: 'a.ts', path: '/tmp/a.ts', isDir: false },
          { name: 'b.ts', path: '/tmp/b.ts', isDir: false },
        ],
        truncated: false,
      })),
    }),
    // The tree reads the shared git-status store; a non-repo answer keeps
    // every row plain (this spec is about the reveal scroll).
    gitStatus: async () => ({ isRepo: false, entries: [] }),
  },
  downloadUrl: () => '/sidebar/file',
}))

interface TreeHarness {
  /** Re-render with new props; the refresh tick reloads the level cache. */
  rerender: (revealed: string[], refreshTick: number) => Promise<void>
  body: HTMLElement
  /** Pin one row's geometry (jsdom has no layout). */
  layoutRow: (top: number, height: number) => void
  scrollTo: ReturnType<typeof vi.fn>
  unmount: () => void
}

async function mountTree(bodyScroll: { top: number, client: number, height: number }): Promise<TreeHarness> {
  const container = document.createElement('div')
  document.body.append(container)
  const root: Root = createRoot(container)
  const render = (revealed: string[], refreshTick: number): void => {
    root.render(createElement(FileTree, {
      sessionId: 's1',
      cwd: '/tmp',
      expanded: [],
      revealed,
      onToggle: () => {},
      onOpenFile: () => {},
      onReferenceFile: () => {},
      refreshTick,
      onUploadRequest: () => {},
      busy: false,
    }))
  }
  await act(async () => { render([], 0) })
  const body = container.firstElementChild as HTMLElement
  const scrollTo = vi.fn()
  Object.defineProperty(body, 'scrollTo', { value: scrollTo })
  Object.defineProperty(body, 'getBoundingClientRect', {
    value: () => ({ top: 100, height: bodyScroll.client }),
  })
  Object.defineProperty(body, 'clientHeight', { value: bodyScroll.client })
  Object.defineProperty(body, 'scrollHeight', { value: bodyScroll.height })
  Object.defineProperty(body, 'scrollTop', { value: bodyScroll.top, writable: true })
  return {
    rerender: async (revealed, refreshTick) => { await act(async () => { render(revealed, refreshTick) }) },
    body,
    layoutRow: (top, height) => {
      const row = body.querySelector('[data-dsh-revealed]')
      expect(row).not.toBeNull()
      Object.defineProperty(row as Element, 'getBoundingClientRect', {
        value: () => ({ top, height }),
      })
    },
    scrollTo,
    unmount: () => { act(() => { root.unmount() }); container.remove() },
  }
}

afterEach(() => { document.body.innerHTML = '' })

describe('fileTree reveal scrolling (show in folder)', () => {
  it('centers the revealed row in the tree body only', async () => {
    // Body: top 100, 300 tall, scrolled 40; row lands at 400, 20 tall →
    // target = 40 + (400 + 10) − (100 + 150) = 200.
    const tree = await mountTree({ top: 40, client: 300, height: 1000 })
    await tree.rerender(['/tmp/a.ts'], 0)
    tree.layoutRow(400, 20)
    await tree.rerender(['/tmp/a.ts'], 1)
    expect(scrollIntoView).not.toHaveBeenCalled()
    expect(tree.scrollTo.mock.calls.map(call => call[0])).toContainEqual({ top: 200, behavior: 'smooth' })
    tree.unmount()
  })

  it('clamps the target to the scrollable range', async () => {
    // 5000px-tall scroller with 300 visible: max scrollTop 4700.
    const tree = await mountTree({ top: 0, client: 300, height: 5000 })
    await tree.rerender(['/tmp/a.ts'], 0)
    tree.layoutRow(9000, 20)
    await tree.rerender(['/tmp/a.ts'], 1)
    expect(tree.scrollTo.mock.calls.map(call => call[0]?.top)).toContainEqual(4700)
    tree.unmount()
  })

  it('scrolls nothing without a reveal', async () => {
    const tree = await mountTree({ top: 0, client: 300, height: 1000 })
    await tree.rerender([], 1)
    expect(tree.scrollTo).not.toHaveBeenCalled()
    tree.unmount()
  })
})

/**
 * 相邻高亮行合并成一个圆角色块：`+` 只看得到**前**一个兄弟，所以方掉底边要靠
 * 「后一个兄弟也高亮」这一半判断。它曾经是 `.explorerRowRevealed:has(+ …)` ——
 * 文件树的每次更新都要重算那条规则（issue #1365）。现在由 `renderLevel` 在渲染时
 * 算好（`revealedNext`），这里钉住它算出来的结果。
 */
describe('fileTree revealed-row merging', () => {
  const revealedRows = (body: HTMLElement): HTMLElement[] =>
    [
      ...body.querySelectorAll<HTMLElement>('[data-dsh-revealed]'),
    ]

  it('marks only the rows followed by another revealed row', async () => {
    const tree = await mountTree({ top: 0, client: 300, height: 1000 })
    await tree.rerender(['/tmp/a.ts', '/tmp/b.ts'], 0)
    const rows = revealedRows(tree.body)
    expect(rows.map(row => row.getAttribute('title'))).toEqual(['/tmp/a.ts', '/tmp/b.ts'])
    expect(rows.map(row => row.hasAttribute('data-dsh-revealed-next'))).toEqual([true, false])
    tree.unmount()
  })

  it('leaves a solo revealed row with its full radius', async () => {
    const tree = await mountTree({ top: 0, client: 300, height: 1000 })
    await tree.rerender(['/tmp/b.ts'], 0)
    const rows = revealedRows(tree.body)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.hasAttribute('data-dsh-revealed-next')).toBe(false)
    tree.unmount()
  })

  it('never merges across a non-revealed row', async () => {
    const tree = await mountTree({ top: 0, client: 300, height: 1000 })
    // a.ts revealed, b.ts not: a.ts must keep its bottom radius.
    await tree.rerender(['/tmp/a.ts'], 0)
    const rows = revealedRows(tree.body)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.hasAttribute('data-dsh-revealed-next')).toBe(false)
    tree.unmount()
  })
})
