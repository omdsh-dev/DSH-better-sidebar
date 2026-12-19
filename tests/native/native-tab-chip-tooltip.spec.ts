import type { NativeTabInfo, NativeTabParams } from '../../src/client/native/tab-adapter.tsx'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
// @vitest-environment jsdom
/**
 * The native chip's hover text names the FILE, not only its basename. The
 * host's chip carries no tooltip of its own, so the plugin's title node is the
 * only place a path can reach the reader.
 */
import { describe, expect, it } from 'vitest'
import {
  createNativeTabRecords,

  NativeTabTitle,
} from '../../src/client/native/tab-adapter.tsx'
import { createBetterSidebarService } from '../../src/client/service.ts'
import { createSidebarStore } from '../../src/client/shell/state.ts'
import { setupReactAct } from '../test-utils.ts'

setupReactAct()

function nativeInfo(id: string, kind: string, title: string): NativeTabInfo {
  return {
    tab: {
      id,
      kind,
      title,
      contentId: `dsh-resource://file/session/s1/work/notes.md`,
      visible: true,
      navigation: { address: `dsh-resource://file/session/s1/work/notes.md`, params: undefined, revision: 0 },
      signal: new AbortController().signal,
    },
  }
}

function createService(): ReturnType<typeof createBetterSidebarService> {
  const service = createBetterSidebarService(createSidebarStore())
  service.registerTab({
    id: 'editor',
    title: () => 'Files',
    icon: (size: number) => createElement('i', { 'data-type-icon': size }),
    component: () => createElement('div'),
  })
  service.registerFileIcon({
    id: 'test:md',
    exts: ['md'],
    icon: () => createElement('i', { 'data-file-glyph': 'md' }),
  })
  return service
}

function renderTitle(props: {
  records: ReturnType<typeof createNativeTabRecords>
  service: ReturnType<typeof createBetterSidebarService>
  info: NativeTabInfo
  paramsOf?: (info: NativeTabInfo) => NativeTabParams | undefined
}): { host: HTMLDivElement, unmount: () => void } {
  const host = document.createElement('div')
  document.body.appendChild(host)
  let root: ReturnType<typeof createRoot> | undefined
  act(() => {
    root = createRoot(host)
    root.render(createElement(NativeTabTitle, {
      records: props.records,
      service: props.service,
      descriptorId: 'editor',
      paramsOf: props.paramsOf,
      useTabInfo: () => props.info,
    } as never))
  })
  return {
    host,
    unmount: () => {
      act(() => { root?.unmount() })
      host.remove()
    },
  }
}

describe('nativeTabTitle file tooltip', () => {
  it('uses the file path as the chip tooltip while the label stays the basename', () => {
    const records = createNativeTabRecords()
    const service = createService()
    const info = nativeInfo('tab1', 'editor', 'notes.md')
    const { host, unmount } = renderTitle({
      records,
      service,
      info,
      paramsOf: () => ({ path: '/work/notes.md' }),
    })
    try {
      const chip = host.querySelector('[title="/work/notes.md"]')
      expect(chip, 'the chip title node carries the absolute path').not.toBeNull()
      expect(chip!.textContent, 'the visible label stays the basename').toBe('notes.md')
      expect(host.textContent).toBe('notes.md')
    }
    finally {
      unmount()
    }
  })

  it('falls back to the title when a page has no path', () => {
    const records = createNativeTabRecords()
    const service = createService()
    const info = nativeInfo('tab2', 'files', 'Files')
    const { host, unmount } = renderTitle({
      records,
      service,
      info,
      paramsOf: () => undefined,
    })
    try {
      expect(host.querySelector('[title="Files"]'), 'a path-less page still gets a tooltip').not.toBeNull()
      expect(host.textContent).toBe('Files')
    }
    finally {
      unmount()
    }
  })
})
