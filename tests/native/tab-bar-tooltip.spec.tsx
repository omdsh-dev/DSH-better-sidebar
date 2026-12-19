import type { SidebarTab } from '../../src/client/shell/state.ts'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
/**
 * The tab strip's hover text names the FILE, not only its basename: two open
 * files called a.ts from different directories must be distinguishable from
 * the strip without opening either one.
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { TabBar } from '../../src/client/shell/tab-bar.tsx'
import { setupReactAct } from '../test-utils.ts'

setupReactAct()

function mountBar(tabs: SidebarTab[]): { tabEls: HTMLElement[], unmount: () => void } {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  act(() => {
    root.render(createElement(TabBar, {
      paneId: 'pane:1',
      tabs,
      active: tabs[0]?.id ?? null,
      onActivate: () => {},
      onClose: () => {},
      onNewTab: () => {},
      newTabOptions: [],
      onDropTab: () => {},
    }))
  })
  const tabEls = [
    ...container.querySelectorAll('[class*="tabList"] > [class*="tab"]'),
  ] as HTMLElement[]
  return {
    tabEls,
    unmount: () => {
      act(() => { root.unmount() })
      container.remove()
    },
  }
}

afterEach(() => { document.body.innerHTML = '' })

describe('tabBar file tooltip', () => {
  it('uses the absolute path for a file tab and keeps the basename as the label', () => {
    const tabs: SidebarTab[] = [
      {
        id: 'f1',
        type: 'editor',
        title: 'a.ts',
        path: '/repo/src/a.ts',
      },
      {
        id: 'f2',
        type: 'editor',
        title: 'a.ts',
        path: '/repo/tests/a.ts',
      },
      { id: 'g1', type: 'git', title: 'Changes' },
    ]
    const { tabEls, unmount } = mountBar(tabs)
    try {
      expect(tabEls.map(el => el.textContent)).toEqual(['a.ts', 'a.ts', 'Changes'])
      expect(tabEls[0]!.title, 'a file tab hovers its absolute path').toBe('/repo/src/a.ts')
      expect(tabEls[1]!.title, 'same basename, other directory, other tooltip').toBe('/repo/tests/a.ts')
      expect(tabEls[2]!.title, 'a page without a path keeps its title').toBe('Changes')
    }
    finally {
      unmount()
    }
  })
})
