import type { EditorToolbarControls, EditorToolbarState, FileViewerProps } from '../../src/client/service.ts'
import type { Context } from '../../src/shared/context-types.ts'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
// @vitest-environment jsdom
/**
 * Unit and mount tests for the embedded draw.io editor viewer:
 * - URL validation and scheme rejection (https/http only)
 * - Embed Mode JSON postMessage framing (init/load/autosave/save)
 * - Strict source + origin validation on inbound postMessage events
 * - Saving through api.fsWrite with mtimeMs optimistic concurrency + conflict reload
 * - Custom self-hosted embedUrl setting via pluginSettings['drawio']
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_DRAWIO_EMBED_URL,
  DRAWIO_EMBED_URL_KEY,
  EMPTY_DRAWIO_XML,
  encodeDrawioLoad,
  encodeDrawioStatus,
  normalizeDrawioXml,
  parseDrawioMessage,
  resolveDrawioEmbedTarget,
} from '../../src/client/editor/drawio-embed.ts'
import { DrawioView } from '../../src/client/editor/drawio-view.tsx'
import { api, SidebarApiError } from '../../src/client/shell/api.ts'
import { createSidebarStore } from '../../src/client/shell/state.ts'

const SAMPLE_XML = '<mxfile><diagram name="Page-1"><mxGraphModel><root><mxCell id="0"/></root></mxGraphModel></diagram></mxfile>'
const EDITED_XML = '<mxfile><diagram name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" value="Edited"/></root></mxGraphModel></diagram></mxfile>'

const mounted: Array<() => void> = []

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.()
  vi.restoreAllMocks()
})

function mountViewer(overrides: Partial<FileViewerProps> = {}) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const store = overrides.store ?? createSidebarStore()
  const states: EditorToolbarState[] = []
  let controls: EditorToolbarControls | null = null
  const onReload = vi.fn()

  const baseProps: FileViewerProps = {
    ctx: {} as Context,
    store,
    scope: { sessionId: 'sess-1' },
    path: '/ws/architecture.drawio',
    title: 'architecture.drawio',
    viewerId: 'drawio',
    content: SAMPLE_XML,
    mtimeMs: 1000,
    toolbar: 'host',
    onToolbarState: (state) => { states.push(state) },
    onToolbarControls: (next) => { controls = next },
    onReload,
    ...overrides,
  }

  act(() => {
    root.render(createElement(DrawioView, baseProps))
  })

  const unmount = (): void => {
    act(() => { root.unmount() })
    container.remove()
  }
  mounted.push(unmount)

  return {
    container,
    store,
    states,
    getControls: () => controls,
    onReload,
    rerender: (next: Partial<FileViewerProps>) => {
      act(() => {
        root.render(createElement(DrawioView, {
...baseProps,
...next,
}))
      })
    },
  }
}

function attachFakeFrame(iframe: HTMLIFrameElement) {
  const posted: Array<{ message: unknown, targetOrigin: string }> = []
  const fakeWindow = {
    postMessage: (message: unknown, targetOrigin: string) => {
      posted.push({ message, targetOrigin })
    },
  }
  Object.defineProperty(iframe, 'contentWindow', {
    configurable: true,
    value: fakeWindow,
  })
  return {
    posted,
    send: (data: unknown, origin = 'https://embed.diagrams.net', source: unknown = fakeWindow) => {
      act(() => {
        window.dispatchEvent(new MessageEvent('message', {
          data,
          origin,
          source: source as MessageEventSource,
        }))
      })
    },
  }
}

describe('drawio-embed protocol helpers', () => {
  it('defaults to embed.diagrams.net with Embed Mode JSON parameters', () => {
    const target = resolveDrawioEmbedTarget(undefined, true)
    expect(target).not.toBeNull()
    expect(target?.origin).toBe(DEFAULT_DRAWIO_EMBED_URL)
    const parsed = new URL(target!.src)
    expect(parsed.searchParams.get('embed')).toBe('1')
    expect(parsed.searchParams.get('proto')).toBe('json')
    expect(parsed.searchParams.get('dark')).toBe('1')
    expect(parsed.searchParams.get('ui')).toBe('min')
    expect(parsed.searchParams.get('noExitBtn')).toBe('1')
    expect(parsed.searchParams.get('saveAndExit')).toBe('0')
  })

  it('accepts a custom self-hosted http/https URL and preserves its path and ui param', () => {
    const target = resolveDrawioEmbedTarget('https://drawio.internal:8443/app/?ui=kennedy', false)
    expect(target?.origin).toBe('https://drawio.internal:8443')
    const parsed = new URL(target!.src)
    expect(parsed.pathname).toBe('/app/')
    expect(parsed.searchParams.get('ui')).toBe('kennedy')
    expect(parsed.searchParams.get('dark')).toBe('0')
    expect(parsed.searchParams.get('proto')).toBe('json')
  })

  it('rejects non-HTTP(S) schemes and malformed URLs', () => {
    expect(resolveDrawioEmbedTarget('javascript:alert(1)', false)).toBeNull()
    expect(resolveDrawioEmbedTarget('data:text/html,<script>1</script>', false)).toBeNull()
    expect(resolveDrawioEmbedTarget('file:///etc/passwd', false)).toBeNull()
    expect(resolveDrawioEmbedTarget('not a url', false)).toBeNull()
  })

  it('normalizes blank files to an editable empty diagram', () => {
    expect(normalizeDrawioXml('')).toBe(EMPTY_DRAWIO_XML)
    expect(normalizeDrawioXml('   \n  ')).toBe(EMPTY_DRAWIO_XML)
    expect(normalizeDrawioXml(SAMPLE_XML)).toBe(SAMPLE_XML)
  })

  it('parses only valid JSON draw.io postMessage frames', () => {
    expect(parseDrawioMessage('{"event":"init"}')).toEqual({ event: 'init' })
    expect(parseDrawioMessage('{"event":"load"}')).toEqual({ event: 'load' })
    expect(parseDrawioMessage('{"event":"autosave","xml":"<mxfile/>"}')).toEqual({ event: 'autosave', xml: '<mxfile/>' })
    expect(parseDrawioMessage('{"event":"save","xml":"<mxfile/>"}')).toEqual({ event: 'save', xml: '<mxfile/>' })
    expect(parseDrawioMessage('{"event":"save"}')).toBeNull()
    expect(parseDrawioMessage({ event: 'init' })).toBeNull()
    expect(parseDrawioMessage('not-json')).toBeNull()
    expect(parseDrawioMessage('{"event":"unknown"}')).toBeNull()
  })

  it('encodes load and status frames', () => {
    expect(JSON.parse(encodeDrawioLoad('', 'blank.drawio'))).toEqual({
      action: 'load',
      xml: EMPTY_DRAWIO_XML,
      autosave: 1,
      title: 'blank.drawio',
    })
    expect(JSON.parse(encodeDrawioStatus('Saved', false))).toEqual({
      action: 'status',
      message: 'Saved',
      modified: false,
    })
  })
})

describe('drawioView component', () => {
  it('completes the init -> load -> autosave -> save handshake and persists via api.fsWrite', async () => {
    const writeSpy = vi.spyOn(api, 'fsWrite').mockResolvedValue({ ok: true, mtimeMs: 2000 })
    const { container, states, getControls } = mountViewer()
    const iframe = container.querySelector('iframe')
    expect(iframe).not.toBeNull()
    expect(iframe?.getAttribute('src')).toContain('https://embed.diagrams.net/')

    const frame = attachFakeFrame(iframe!)

    // Wrong origin and wrong source messages must be ignored.
    frame.send('{"event":"init"}', 'https://evil.example')
    frame.send('{"event":"init"}', 'https://embed.diagrams.net', window)
    expect(frame.posted).toHaveLength(0)

    // Genuine init triggers load with the document XML.
    frame.send('{"event":"init"}')
    expect(frame.posted).toHaveLength(1)
    expect(frame.posted[0]?.targetOrigin).toBe('https://embed.diagrams.net')
    expect(JSON.parse(String(frame.posted[0]?.message))).toEqual({
      action: 'load',
      xml: SAMPLE_XML,
      autosave: 1,
      title: 'architecture.drawio',
    })

    frame.send('{"event":"load"}')
    expect(container.querySelector('[data-drawio-embed="ready"]')).not.toBeNull()

    // Autosave marks the toolbar dirty without writing yet.
    frame.send(JSON.stringify({ event: 'autosave', xml: EDITED_XML }))
    expect(states.at(-1)?.dirty).toBe(true)
    expect(writeSpy).not.toHaveBeenCalled()

    // Host toolbar save writes draft XML with the mtimeMs baseline.
    await act(async () => {
      getControls()?.save()
      await Promise.resolve()
    })
    expect(writeSpy).toHaveBeenCalledWith({ sessionId: 'sess-1' }, '/ws/architecture.drawio', EDITED_XML, 1000)
    expect(states.at(-1)?.dirty).toBe(false)
    expect(states.at(-1)?.saveState).toBe('saved')
    expect(JSON.parse(String(frame.posted.at(-1)?.message))).toEqual({
      action: 'status',
      message: '',
      modified: false,
    })
  })

  it('surfaces a conflict banner on fs-conflict and reloads fresh bytes on click', async () => {
    vi.spyOn(api, 'fsWrite').mockRejectedValue(new SidebarApiError('fs-conflict', 'changed on disk'))
    const { container, onReload, rerender } = mountViewer()
    const frame = attachFakeFrame(container.querySelector('iframe')!)
    frame.send('{"event":"init"}')
    frame.send('{"event":"load"}')

    await act(async () => {
      frame.send(JSON.stringify({ event: 'save', xml: EDITED_XML }))
      await Promise.resolve()
    })

    const reloadButton = container.querySelector('button')
    expect(reloadButton).not.toBeNull()
    act(() => { reloadButton?.click() })
    expect(onReload).toHaveBeenCalledTimes(1)

    const diskXml = '<mxfile><diagram name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="2" value="From disk"/></root></mxGraphModel></diagram></mxfile>'
    rerender({ content: diskXml, mtimeMs: 3000 })
    const loadFrames = frame.posted
      .map(entry => JSON.parse(String(entry.message)) as { action: string, xml?: string })
      .filter(entry => entry.action === 'load')
    expect(loadFrames.at(-1)?.xml).toBe(diskXml)
  })

  it('uses a custom embedUrl from pluginSettings and refuses invalid URLs', () => {
    const store = createSidebarStore()
    store.setPrefs({
      ...store.getPrefs(),
      pluginSettings: {
        ...store.getPrefs().pluginSettings,
        drawio: { [DRAWIO_EMBED_URL_KEY]: 'https://drawio.corp.local' },
      },
    })
    const { container } = mountViewer({ store })
    expect(container.querySelector('iframe')?.getAttribute('src')).toContain('https://drawio.corp.local/')

    act(() => {
      store.setPrefs({
        ...store.getPrefs(),
        pluginSettings: {
          ...store.getPrefs().pluginSettings,
          drawio: { [DRAWIO_EMBED_URL_KEY]: 'javascript:alert(1)' },
        },
      })
    })
    expect(container.querySelector('iframe')).toBeNull()
    expect(container.querySelector('[data-drawio-embed="error"]')).not.toBeNull()
  })

  it('renders an error pane instead of mounting the iframe for over-limit or missing content', () => {
    const large = mountViewer({
content: undefined,
largeFile: { size: 5_000_000 },
})
    expect(large.container.querySelector('iframe')).toBeNull()
    expect(large.container.querySelector('[data-drawio-embed="error"]')).not.toBeNull()
    expect(large.states.at(-1)?.largeFile).toBe(true)

    const missing = mountViewer({ content: undefined })
    expect(missing.container.querySelector('iframe')).toBeNull()
    expect(missing.container.querySelector('[data-drawio-embed="error"]')).not.toBeNull()
  })
})
