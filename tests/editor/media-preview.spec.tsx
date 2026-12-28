import type { Root } from 'react-dom/client'

import type { FileViewerProps } from '../../src/client/service.ts'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
/**
 * Built-in media preview: on a paired remote page the `<video>`/`<audio>`
 * element source must name the `/remote` channel itself — the remote plugin's
 * fetch/src patches cover fetch, EventSource, WebSocket, img, script and
 * iframe, but not HTMLMediaElement.src.
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MediaPreview } from '../../src/client/builtins/media-preview.tsx'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let mounted: { root: Root, container: HTMLElement }[] = []

afterEach(() => {
  for (const { root, container } of mounted) {
    act(() => { root.unmount() })
    container.remove()
  }
  mounted = []
  vi.unstubAllGlobals()
})

describe('media preview source on a paired remote page', () => {
  it('names the gated /remote channel for the video source while the viewer prop stays bare', () => {
    vi.stubGlobal('__DSH_REMOTE_CHANNEL_BOOT__', {})
    const document = globalThis.document as { baseURI?: string }
    const previous = document.baseURI
    Object.defineProperty(document, 'baseURI', { value: 'https://host.example.test/', configurable: true, writable: true })
    try {
      const container = globalThis.document.createElement('div')
      globalThis.document.body.append(container)
      const root = createRoot(container)
      mounted.push({ root, container })
      act(() => {
        root.render(createElement(MediaPreview, {
          ctx: {} as never,
          store: {} as never,
          scope: { sessionId: 's1', cwd: '/ws' },
          path: '/ws/clip.mp4',
          title: 'clip.mp4',
          viewerId: 'media',
          mediaUrl: 'https://host.example.test/sidebar/file?sessionId=s1&path=%2Fws%2Fclip.mp4&cwd=%2Fws',
        } as FileViewerProps))
      })
      const video = container.querySelector('video')
      expect(video?.getAttribute('src'))
        .toBe('https://host.example.test/remote/sidebar/file?sessionId=s1&path=%2Fws%2Fclip.mp4&cwd=%2Fws')
    }
    finally {
      Object.defineProperty(globalThis.document, 'baseURI', { value: previous, configurable: true, writable: true })
    }
  })
})
