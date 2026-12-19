import type { MarkdownFileMentions } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { Root } from 'react-dom/client'
import type { Context } from '../../src/shared/context-types.ts'
import { Context as CordisContext } from '@deepseek-ai/cordis'
import { MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { markdownTextProps } from '../../src/client/editor/markdown-labels.tsx'
import { attachLocale } from '../../src/client/locales/index.ts'
import { isAbsoluteMarkdownPath, markdownMentionsFor, registerChatMarkdownMentions } from '../../src/client/sidechat/chat-mentions.ts'
import { setupReactAct } from '../test-utils.ts'

setupReactAct()

const labels = {
  copyLabel: 'Copy',
  copiedLabel: 'Copied',
  codeLabel: 'Code',
  wrapLabel: 'Wrap',
  unwrapLabel: 'Unwrap',
}
const roots: Root[] = []
const disposers: Array<() => void | Promise<void>> = []

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  for (const dispose of disposers.splice(0).reverse()) await dispose()
  document.body.innerHTML = ''
  attachLocale(undefined)
})

describe('absolute Markdown chat mentions', () => {
  it('recognizes complete absolute Markdown paths on supported platforms', () => {
    for (const path of ['/Users/x/notes/a.md', '/notes/README.MARKDOWN', '//server/share/notes/a.md']) {
      expect(isAbsoluteMarkdownPath(path, '/workspace'), path).toBe(true)
    }
    for (const path of ['C:\\notes\\a.md', 'D:/notes/a.MarkDown', '\\\\server\\share\\notes\\a.md']) {
      expect(isAbsoluteMarkdownPath(path, 'C:\\workspace'), path).toBe(true)
    }
    for (const value of [
      'notes/a.md',
      'a.md',
      '@notes/a.md',
      '/notes/a.txt',
      '/notes/a.md?raw=1',
      'https://example.com/a.md',
      '/notes/a b.md',
      '/notes/a.md\n',
      'C:notes\\a.md',
      '\\\\server\\share.md',
      'C:\\notes\\a.md',
      '\\\\server\\share\\notes\\a.md',
      '/notes/we\\ird.md',
    ]) {
      expect(isAbsoluteMarkdownPath(value, '/workspace'), value).toBe(false)
    }
  })

  it('keeps a stock match and routes a new absolute path through the chat opener', () => {
    const opened: string[] = []
    const stockMatch = {
      open: () => { opened.push('stock') },
      label: 'Stock file',
      title: '/stock/a.md',
    }
    const stock: MarkdownFileMentions = {
      resolve: value => value === '/stock/a.md'
        ? stockMatch
        : undefined,
    }
    const mentions = markdownMentionsFor({
      openFile: (path) => { opened.push(path) },
    }, stock)
    expect(mentions.resolve('/stock/a.md')).toBe(stockMatch)
    mentions.resolve('/stock/a.md')?.open()
    const path = '/Users/x/notes/a.md'
    expect(mentions.resolve(path)?.title).toBe(path)
    mentions.resolve(path)?.open()
    expect(mentions.resolve('notes/a.md')).toBeUndefined()
    expect(opened).toEqual(['stock', path])
  })

  it('attaches the host file gesture to the added match without touching stock matches', () => {
    const opened: string[] = []
    const stockMatch = {
      open: () => { opened.push('stock') },
      label: 'Stock file',
      title: '/stock/a.md',
    }
    const stock: MarkdownFileMentions = {
      resolve: value => value === '/stock/a.md'
        ? stockMatch
        : undefined,
    }
    const trigger = (path: string) => ({
      tabIndex: 0,
      onContextMenu: () => { opened.push(`menu:${path}`) },
    })
    const seen: string[] = []
    const mentions = markdownMentionsFor(
      {
        openFile: (path) => { opened.push(path) },
      },
      stock,
      '/workspace',
      () => true,
      (path) => { seen.push(path); return trigger(path) },
    )
    expect(mentions.resolve('/stock/a.md')).toBe(stockMatch)
    expect(seen).toEqual([])
    const path = '/Users/x/notes/a.md'
    const added = mentions.resolve(path)
    expect(added?.contextMenuProps?.tabIndex).toBe(0)
    expect(seen).toEqual([path])
    added?.open()
    expect(opened).toEqual([path])
    // A host gesture refusal must not make the file unclickable.
    const broken = markdownMentionsFor(
      {
        openFile: (value) => { opened.push(value) },
      },
      undefined,
      '/workspace',
      () => true,
      () => { throw new Error('no gesture') },
    )
    expect(broken.resolve(path)?.contextMenuProps).toBeUndefined()
    broken.resolve(path)?.open()
    expect(opened).toEqual([path, path])
  })

  it('registers after the real Cordis service arrives, forwards the host gesture, and restores on release', async () => {
    const context = new CordisContext()
    disposers.push(context.provide('sessions', {
      list: {
        getSnapshot: () => ({ byId: {} }),
      },
    } as never))
    const disposeMentions = registerChatMarkdownMentions(context as unknown as Context)
    disposers.push(disposeMentions)
    expect(context.get('chatFileMentions')).toBeUndefined()

    const opened: string[] = []
    const stockMatch = {
      open: () => { opened.push('stock') },
      label: 'Stock file',
      title: '/stock/a.md',
    }
    const stock: MarkdownFileMentions = {
      resolve: value => value === '/stock/a.md'
        ? stockMatch
        : undefined,
    }
    const gestureSeen: Array<((path: string) => { tabIndex: number }) | undefined> = []
    const originalForClosing = (
      _owner: { openFile: (path: string) => void },
      _sessionId: string,
      getFileTriggerProps?: (path: string) => { tabIndex: number },
    ): MarkdownFileMentions => {
      gestureSeen.push(getFileTriggerProps)
      return stock
    }
    const service = { forClosing: originalForClosing }
    disposers.push(context.provide('chatFileMentions', service))
    await new Promise<void>(resolve => setTimeout(resolve, 0))

    expect(service.forClosing).not.toBe(originalForClosing)
    const owner = {
      openFile: (path: string) => { opened.push(path) },
    }
    const trigger = () => ({ tabIndex: 0 })
    const mentions = service.forClosing(owner, 's1', trigger)
    expect(gestureSeen).toEqual([trigger])
    expect(mentions?.resolve('/stock/a.md')).toBe(stockMatch)
    const path = '/Users/x/notes/a.md'
    const existingLink = mentions?.resolve(path)
    expect(existingLink?.contextMenuProps?.tabIndex).toBe(0)
    existingLink?.open()
    expect(opened).toEqual([path])

    await disposeMentions()
    expect(service.forClosing).toBe(originalForClosing)
    expect(service.forClosing(owner, 's1')?.resolve(path)).toBeUndefined()
    existingLink?.open()
    expect(opened).toEqual([path])
  })

  it('stops extending results when a later host wrapper remains installed', async () => {
    const context = new CordisContext()
    const disposeMentions = registerChatMarkdownMentions(context as unknown as Context)
    disposers.push(disposeMentions)

    const stock: MarkdownFileMentions = {
      resolve: () => undefined,
    }
    const originalForClosing = (_owner: { openFile: (path: string) => void }, _sessionId: string): MarkdownFileMentions => stock
    const service = { forClosing: originalForClosing }
    disposers.push(context.provide('chatFileMentions', service))
    await new Promise<void>(resolve => setTimeout(resolve, 0))

    const installedWrapper = service.forClosing
    let laterWrapperCalls = 0
    service.forClosing = function (owner, sessionId) {
      laterWrapperCalls++
      return installedWrapper.call(service, owner, sessionId)
    }
    await disposeMentions()

    const owner = {
      openFile: (_path: string) => {},
    }
    const mentions = service.forClosing(owner, 's1')
    expect(laterWrapperCalls).toBe(1)
    expect(mentions).toBe(stock)
    expect(mentions?.resolve('/Users/x/notes/a.md')).toBeUndefined()
  })

  it('renders only a claimed inline-code path as a keyboard-accessible button', async () => {
    const opened: string[] = []
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    const path = '/Users/x/notes/a.md'
    const tick = String.fromCharCode(96)
    await act(async () => {
      root.render(createElement(MarkdownText, {
        ...markdownTextProps(`${tick + path + tick} and ${tick}notes/a.md${tick}`, labels),
        fileMentions: markdownMentionsFor({
          openFile: (value) => { opened.push(value) },
        }, undefined),
      }))
    })
    const button = container.querySelector('code button')
    expect(button?.getAttribute('type')).toBe('button')
    expect(button?.getAttribute('title')).toBe(path)
    expect(button?.getAttribute('aria-label')).toContain(path)
    expect(container.querySelectorAll('code button')).toHaveLength(1)
    expect(container.querySelectorAll('code')).toHaveLength(2)
    await act(async () => { (button as HTMLButtonElement).click() })
    expect(opened).toEqual([path])
  })
})
