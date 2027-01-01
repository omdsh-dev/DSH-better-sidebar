import type { EditorToolbarControls, FileViewerProps } from '../../src/client/service.ts'
import type { Context } from '../../src/shared/context-types.ts'
import { EditorView } from '@codemirror/view'
import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
/**
 * Obsidian-style wikilinks in the markdown preview (issue #1508).
 *
 * The preview is rendered through the REAL TextEditor and host `MarkdownText`;
 * only the host search is mocked, so a passing case pins the whole path from
 * `api.fsSearch` → `pathImages` / MarkdownDelegateProvider → open file:
 *  - `![[diagram.png]]` and `![[diagram.png|alias]]` render local images via
 *    the existing pathImages vocabulary;
 *  - `[[Note]]` and `[[Note|alias]]` render clickable host file links that open
 *    the resolved .md through the sidebar service;
 *  - fenced/inline code, escaped wikilinks and unresolved or ambiguous names
 *    stay literal text (never a broken image or dead link);
 *  - the preview transformation never changes the editor/save source.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TextEditor } from '../../src/client/editor/text-editor.tsx'
import { attachLocale } from '../../src/client/locales/index.ts'
import { createBetterSidebarService } from '../../src/client/service.ts'
import { allLeaves, createSidebarStore } from '../../src/client/shell/state.ts'
import { renderRoot, setupReactAct } from '../test-utils.ts'

setupReactAct()

const { fsSearch, fsWrite } = vi.hoisted(() => ({
  fsSearch: vi.fn(),
  fsWrite: vi.fn(),
}))

vi.mock('../../src/client/shell/api.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/client/shell/api.ts')>()
  return {
    ...actual,
    api: {
      ...actual.api,
      fsSearch: (...args: unknown[]) => fsSearch(...args),
      fsWrite: (...args: unknown[]) => fsWrite(...args),
    },
  }
})

/** Minimal structural fake of the DSH LocaleService face the sidebar uses. */
class FakeLocale {
  active: string = 'en'
  getSnapshot(): { active: string } { return { active: this.active } }
  subscribe(_fn: () => void): () => void { return () => {} }
}

let sessionCounter = 0
function nextSession(): string {
  sessionCounter += 1
  return `md-wiki-${sessionCounter}`
}

interface Mounted {
  container: HTMLDivElement
  tabs: () => { type: string, path?: string }[]
  controls: () => EditorToolbarControls
  unmount: () => void
}

/** Mount the real markdown viewer over a workspace with a deterministic search. */
function mountEditor(content: string, path = '/ws/notes/demo.md', visible = true): Mounted {
  const sessionId = nextSession()
  attachLocale(new FakeLocale())
  const store = createSidebarStore()
  const service = createBetterSidebarService(store)
  service.registerTab({
    id: 'editor',
    title: 'Editor',
    dedupeKey: tab => tab.path,
    component: () => null,
  })
  store.setSession(sessionId)
  const ctx = {
    betterSidebar: service,
    get: (name: string) => {
      if (name === 'betterSidebar')
        return service
      return undefined
    },
    sessions: {
      list: {
        subscribe: () => () => {},
        getSnapshot: () => ({
          byId: {
            [sessionId]: { cwd: '/ws' },
          },
        }),
      },
    },
  } as unknown as Context
  let controls: EditorToolbarControls | null = null
  const props: FileViewerProps = {
    ctx,
    store,
    scope: { sessionId, cwd: '/ws' },
    path,
    title: 'demo.md',
    viewerId: 'markdown',
    content,
    mtimeMs: 10,
    visible,
    toolbar: 'host',
    onToolbarControls: (next: EditorToolbarControls | null) => { controls = next },
  }
  const mounted = renderRoot(createElement(TextEditor, props))
  return {
    container: mounted.container,
    tabs: () => allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs),
    controls: () => {
      if (controls === null)
        throw new Error('the editor registered no toolbar controls')
      return controls
    },
    unmount: mounted.unmount,
  }
}

/** Let the mocked search promises, React effects and markdown rendering settle. */
async function flush(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 8; round += 1) await Promise.resolve()
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    for (let round = 0; round < 4; round += 1) await Promise.resolve()
  })
}

function click(element: HTMLElement): void {
  act(() => { element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
}

function searchResult(matches: string[], dirs: string[] = [], truncated = false): {
  matches: string[]
  dirs: string[]
  truncated: boolean
} {
  return { matches, dirs, truncated }
}

beforeEach(() => {
  attachLocale(undefined)
  fsSearch.mockReset()
  fsWrite.mockReset()
  fsWrite.mockResolvedValue({ ok: true, mtimeMs: 11 })
  fsSearch.mockImplementation(async (_scope: unknown, query: string) => {
    switch (query) {
      case 'diagram.png':
        return searchResult(['assets/diagram.png'])
      case 'Note.md':
        return searchResult(['notes/Note.md'])
      case 'Plain.md':
        return searchResult(['notes/Plain.md'])
      case 'Guide.md':
        return searchResult(['notes/Guide.md'])
      case 'dup.png':
        return searchResult(['a/dup.png', 'b/dup.png'])
      case 'Dup.md':
        return searchResult(['a/Dup.md', 'b/Dup.md'])
      default:
        return searchResult([])
    }
  })
})

afterEach(() => {
  attachLocale(undefined)
  document.body.innerHTML = ''
  localStorage.clear()
})

describe('markdown preview wikilinks', () => {
  it('renders image embeds and clickable note links, skipping code and escaped syntax', async () => {
    const source = [
      '![[diagram.png|Architecture]]',
      '',
      '[[Note|Alias]] and [[Plain]]',
      '',
      'Inline `![[diagram.png]]` and `[[Note]]` stay code.',
      '',
      '```md',
      '![[diagram.png]]',
      '[[Note]]',
      '[[Escaped]]',
      '```',
      '',
      '\\[[Escaped]] and \\![[diagram.png]] stay escaped.',
      '',
      '[[Missing]] and ![[missing.png]] fall back.',
    ].join('\n')
    const mounted = mountEditor(source)
    try {
      await flush()
      const surface = mounted.container.querySelector<HTMLElement>('[data-dsh-md-surface]')
      expect(surface).not.toBeNull()
      const img = surface!.querySelector<HTMLImageElement>('img[alt="Architecture"]')
      expect(img, 'resolved embed renders through pathImages').not.toBeNull()
      const src = new URL(img!.getAttribute('src')!)
      expect(src.pathname.endsWith('/sidebar/file')).toBe(true)
      expect(src.searchParams.get('path')).toBe('/ws/assets/diagram.png')
      expect(img!.getAttribute('alt')).toBe('Architecture')
      // Only the one real embed renders an image; escaped/inline code do not.
      expect(surface!.querySelectorAll('img')).toHaveLength(1)

      const aliasLink = surface!.querySelector<HTMLButtonElement>('button[title="/ws/notes/Note.md"]')
      const plainLink = surface!.querySelector<HTMLButtonElement>('button[title="/ws/notes/Plain.md"]')
      expect(aliasLink?.textContent).toBe('Alias')
      expect(plainLink?.textContent).toBe('Plain')
      // Escaped / unresolved / code examples never become file links.
      expect(surface!.querySelector('button[title="/ws/notes/Escaped.md"]')).toBeNull()
      expect(surface!.querySelector('button[title="/ws/notes/Missing.md"]')).toBeNull()
      // Code text is preserved verbatim.
      expect(surface!.querySelector('pre')?.textContent).toContain('![[diagram.png]]')
      expect(surface!.querySelector('pre')?.textContent).toContain('[[Note]]')
      expect(surface!.querySelector('code')?.textContent).toContain('![[diagram.png]]')
      // Missing embeds stay literal (never a broken <img> with a guessed path).
      expect(surface!.textContent).toContain('missing.png')
      expect(surface!.textContent).toContain('[[Missing]]')
      expect(fsSearch).not.toHaveBeenCalledWith(expect.anything(), 'Escaped.md', expect.anything(), expect.anything())

      click(aliasLink!)
      click(plainLink!)
      expect(mounted.tabs().map(tab => ({ type: tab.type, path: tab.path }))).toEqual([
        { type: 'editor', path: '/ws/notes/Note.md' },
        { type: 'editor', path: '/ws/notes/Plain.md' },
      ])
    }
    finally {
      mounted.unmount()
    }
  })

  it('falls back literally for ambiguous names and stays quiet when search fails', async () => {
    fsSearch.mockImplementation(async (_scope: unknown, query: string) => {
      if (query === 'dup.png')
        return searchResult(['a/dup.png', 'b/dup.png'])
      if (query === 'Dup.md')
        return searchResult(['a/Dup.md', 'b/Dup.md'])
      if (query === 'Broken.md')
        throw new Error('search failed')
      return searchResult([])
    })
    const mounted = mountEditor([
      '![[dup.png]]',
      '',
      '[[Dup]]',
      '',
      '[[Broken]]',
      '',
      '**other content still renders**',
    ].join('\n'))
    try {
      await flush()
      const surface = mounted.container.querySelector<HTMLElement>('[data-dsh-md-surface]')!
      expect(surface.querySelectorAll('img')).toHaveLength(0)
      expect(surface.querySelector('button[title="/ws/a/Dup.md"]')).toBeNull()
      expect(surface.querySelector('button[title="/ws/b/Dup.md"]')).toBeNull()
      expect(surface.querySelector('button[title="/ws/Broken.md"]')).toBeNull()
      expect(surface.textContent).toContain('dup.png')
      expect(surface.textContent).toContain('Dup')
      expect(surface.textContent).toContain('Broken')
      expect(surface.querySelector('strong')?.textContent).toBe('other content still renders')
    }
    finally {
      mounted.unmount()
    }
  })

  it('opens a heading wikilink at the note through the existing anchor carrier', async () => {
    const mounted = mountEditor('[[Guide#Intro]]\n')
    try {
      await flush()
      const surface = mounted.container.querySelector<HTMLElement>('[data-dsh-md-surface]')!
      const link = surface.querySelector<HTMLButtonElement>('button[title="/ws/notes/Guide.md#Intro"]')
      expect(link?.textContent).toBe('Guide > Intro')
      click(link!)
      expect(mounted.tabs().map(tab => ({ type: tab.type, path: tab.path }))).toEqual([
        { type: 'editor', path: '/ws/notes/Guide.md' },
      ])
    }
    finally {
      mounted.unmount()
    }
  })

  it('keeps the original wikilink source for editing and saving', async () => {
    const source = '![[diagram.png]]\n\n[[Note|Alias]]\n'
    const mounted = mountEditor(source)
    try {
      await flush()
      expect(mounted.container.querySelector('img')).not.toBeNull()
      expect(mounted.container.querySelector('button[title="/ws/notes/Note.md"]')).not.toBeNull()

      act(() => { mounted.controls().setMode('edit') })
      const host = mounted.container.querySelector<HTMLElement>('.cm-editor')
      const view = EditorView.findFromDOM(host!)
      expect(view, 'the editor view is mounted').not.toBeNull()
      expect(view!.state.doc.toString()).toBe(source)

      await act(async () => { mounted.controls().save() })
      await act(async () => { await Promise.resolve() })
      expect(fsWrite).toHaveBeenCalledTimes(1)
      expect(fsWrite.mock.calls[0]?.[2]).toBe(source)
    }
    finally {
      mounted.unmount()
    }
  })

  it('issues no workspace search while the preview tab is hidden', async () => {
    const mounted = mountEditor('[[Note]]\n', '/ws/notes/demo.md', false)
    try {
      await flush()
      expect(fsSearch).not.toHaveBeenCalled()
      expect(mounted.container.querySelector('button[title="/ws/notes/Note.md"]')).toBeNull()
    }
    finally {
      mounted.unmount()
    }
  })
})
