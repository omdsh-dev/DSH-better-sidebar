import type { SidebarTab } from '../../src/client/shell/state.ts'
/**
 * Bottom-panel tab chip parity with the official sidebar tab (#1432).
 *
 * The host's dockkit tab recipe (dockkit.module.css `.tab` / `.tabActive` /
 * `.tabTitle` / `.tabClose` / `.addTab`) is the source of truth: a 28px
 * rounded chip in a 38px strip, tag fill on the active chip, hover fill
 * otherwise, a title that fades at its trailing edge, a 20px close control
 * overlaid on the chip and shown only on active/hover/focus, hairline
 * separators that go blank beside the active chip, and a 28px borderless add
 * button. The inner trigger is a real `<button>`; it must never fall back to
 * browser-default button chrome (the square bordered box this issue reported).
 */
// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TabBar } from '../../src/client/shell/tab-bar.tsx'
import { renderRoot, setupReactAct } from '../test-utils.ts'

setupReactAct()

const css = readFileSync('src/client/shell/workbench.module.css', 'utf8').replace(/\r\n/g, '\n')

function block(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`).exec(css)
  expect(match, `missing rule: ${selector}`).not.toBeNull()
  return match![1]!
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('bottom-panel tab style matches the official sidebar chip', () => {
  it('renders a 28px rounded chip inside the 38px transparent strip', () => {
    const strip = block('.tabBar')
    expect(strip).toContain('height: 38px')
    expect(strip).toContain('padding: 10px 6px 0 10px')
    expect(strip).toContain('align-items: center')
    expect(strip).toContain('background: transparent')
    expect(strip).not.toContain('border-bottom')
    expect(strip).toContain('--ds-tab-radius: 8px')
    expect(block('.tabList')).toContain('align-items: center')

    const tab = block('.tab')
    expect(tab).toContain('box-sizing: content-box')
    expect(tab).toContain('height: 28px')
    expect(tab).toContain('min-width: 80px')
    expect(tab).toContain('max-width: 170px')
    expect(tab).toContain('padding: 0 10px')
    expect(tab).toContain('border-radius: var(--ds-tab-radius)')
    expect(tab).toContain('font: var(--dsw-font-xs-13)')
    expect(tab).toContain('line-height: 1')
    expect(tab).not.toContain('border-right')
  })

  it('clears browser chrome on the trigger and fades the title like the host', () => {
    const trigger = block('.tabTrigger')
    for (const declaration of [
      'border: 0',
      'background: transparent',
      'padding: 0',
      'margin: 0',
      'font: inherit',
    ]) {
      expect(trigger).toContain(declaration)
    }
    expect(trigger).toContain('flex: 1 1 auto')
    expect(trigger).toContain('min-width: 0')
    expect(trigger).not.toContain('mask-image')

    const content = block('.tabContent')
    expect(content).toContain('gap: 5px')
    expect(content).toContain('overflow: hidden')
    expect(content).toContain('line-height: 1.4')
    expect(content).toContain('mask-image: linear-gradient(to right, black calc(100% - 16px), transparent)')

    const title = block('.tabTitle')
    expect(title).toContain('overflow: hidden')
    expect(title).toContain('white-space: nowrap')
    expect(title).not.toContain('text-overflow: ellipsis')
    expect(title).toContain('line-height: 1.4')

    expect(css).toMatch(/\.tab:focus-within \.tabContent,\s*\.tabActive \.tabContent\s*\{[^}]*calc\(100% - 30px\)[^}]*calc\(100% - 14px\)/)
    expect(css).toMatch(/\.tab:hover \.tabContent\s*\{[^}]*calc\(100% - 30px\)[^}]*calc\(100% - 14px\)/)
  })

  it('paints active, hover, focus and drag states from host tokens', () => {
    expect(block('.tabActive')).toContain('background: var(--dsw-alias-markdown-tag)')
    expect(block('.tabActive')).toContain('color: var(--dsw-alias-label-primary)')
    expect(css).toMatch(/@media \(hover: hover\)\s*\{[\s\S]*?\.tab:hover\s*\{[^}]*background: var\(--dsw-alias-interactive-bg-hover\)/)
    expect(block('.tabDragging')).toContain('opacity: 0.5')
  })

  it('overlays a 20px close control shown only on active, hover or focus-within', () => {
    const close = block('.tabClose')
    expect(close).toContain('position: absolute')
    expect(close).toContain('top: 4px')
    expect(close).toContain('right: 4px')
    expect(close).toContain('width: 20px')
    expect(close).toContain('height: 20px')
    expect(close).toContain('border-radius: var(--ds-tab-radius)')
    expect(close).toContain('opacity: 0')
    expect(close).toContain('pointer-events: none')
    expect(block('.tab:focus-within .tabClose,\n.tabActive .tabClose')).toContain('opacity: 1')
    expect(block('.tab:focus-within .tabClose,\n.tabActive .tabClose')).toContain('pointer-events: auto')
    expect(css).toMatch(/@media \(hover: hover\)\s*\{[\s\S]*?\.tab:hover \.tabClose\s*\{[^}]*opacity: 1[^}]*pointer-events: auto/)
  })

  it('draws a 10px separator slot erased beside the active chip and a 28px add control', () => {
    expect(block('.tab + .tab')).toContain('margin-left: 10px')
    const separator = block('.tab + .tab::before')
    expect(separator).toContain('width: 0.5px')
    expect(separator).toContain('height: 14px')
    expect(separator).toContain('background: var(--dsw-alias-border-l4)')
    expect(block('.tab.tabActive::before,\n.tab.tabActive + .tab::before')).toContain('background: transparent')

    const add = block('.tabBarPlus')
    expect(add).toContain('width: 28px')
    expect(add).toContain('height: 28px')
    expect(add).toContain('margin: 0 0 0 4px')
    expect(add).toContain('border-radius: var(--ds-tab-radius)')
    expect(add).toContain('background: transparent')
    expect(add).toContain('color: var(--dsw-alias-label-secondary)')

    expect(css).toContain('.tabTrigger:focus-visible,')
  })
})

describe('bottom-panel tab motion', () => {
  it('jumps to the first active chip and glides to later active chips', () => {
    const scrollIntoView = vi.fn()
    const previous = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollIntoView
    const tabs: SidebarTab[] = [
      { id: 't1', type: 'editor', title: 'First' },
      { id: 't2', type: 'editor', title: 'Second' },
      { id: 't3', type: 'editor', title: 'Third' },
    ]
    const render = (active: string) => createElement(TabBar, {
      paneId: 'pane:1',
      tabs,
      active,
      onActivate: () => {},
      onClose: () => {},
      onNewTab: () => {},
      newTabOptions: [],
      onDropTab: () => {},
    })
    const view = renderRoot(render('t1'))
    try {
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
      expect(scrollIntoView.mock.calls[0]?.[0]).toMatchObject({ block: 'nearest', inline: 'nearest', behavior: 'auto' })
      scrollIntoView.mockClear()
      view.rerender(render('t3'))
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
      expect(scrollIntoView.mock.calls[0]?.[0]).toMatchObject({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
    }
    finally {
      view.unmount()
      if (previous === undefined)
        delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView
      else HTMLElement.prototype.scrollIntoView = previous
    }
  })

  it('marks the dragged chip and clears the mark on dragend', () => {
    const tabs: SidebarTab[] = [
      { id: 't1', type: 'editor', title: 'First' },
      { id: 't2', type: 'editor', title: 'Second' },
    ]
    const view = renderRoot(createElement(TabBar, {
      paneId: 'pane:1',
      tabs,
      active: 't1',
      onActivate: () => {},
      onClose: () => {},
      onNewTab: () => {},
      newTabOptions: [],
      onDropTab: () => {},
    }))
    try {
      const chips = [
        ...view.container.querySelectorAll<HTMLElement>('[class*="tabList"] > [class*="tab"]'),
      ]
      expect(chips).toHaveLength(2)
      const dataTransfer = {
        setData: vi.fn(),
        effectAllowed: '',
      }
      const start = new Event('dragstart', { bubbles: true, cancelable: true })
      Object.defineProperty(start, 'dataTransfer', { value: dataTransfer })
      act(() => { chips[0]!.dispatchEvent(start) })
      expect(chips[0]!.className).toMatch(/tabDragging/)
      expect(chips[1]!.className).not.toMatch(/tabDragging/)
      act(() => { chips[0]!.dispatchEvent(new Event('dragend', { bubbles: true })) })
      expect(chips[0]!.className).not.toMatch(/tabDragging/)
    }
    finally {
      view.unmount()
    }
  })
})
