import type { SessionScope } from '../../src/client/shell/api.ts'
/**
 * The pure half of Obsidian-style wikilinks (issue #1508):
 *  - syntax collection/deduplication, code masking, escapes and API-safe
 *    targets;
 *  - rewriting resolved tokens into ordinary markdown images/links (which then
 *    reuse the existing pathImages and MarkdownDelegateProvider pipelines);
 *  - workspace name / relative-path lookup through the injected `fs.search`
 *    contract, with literal fallback for misses, same-name ambiguity,
 *    truncated results, search failures and aborts.
 */
import { describe, expect, it, vi } from 'vitest'
import { createMarkdownPathImages } from '../../src/client/editor/markdown-images.ts'
import {
  collectWikilinkRequests,
  resolveWikilinkRequests,
  rewriteMarkdownWikilinks,
} from '../../src/client/editor/markdown-wikilinks.ts'

const scope: SessionScope = { sessionId: 's1', cwd: '/ws' }
const docPath = '/ws/notes/demo.md'

function result(matches: string[], dirs: string[] = [], truncated = false): {
  matches: string[]
  dirs: string[]
  truncated: boolean
} {
  return { matches, dirs, truncated }
}

/** The resolutions map for the known target entries in one source. */
function mapsFor(text: string, targets: Record<string, string>): Map<string, string> {
  const resolved = new Map<string, string>()
  for (const request of collectWikilinkRequests(text)) {
    const target = targets[request.target]
    if (target !== undefined)
      resolved.set(request.key, target)
  }
  return resolved
}

describe('collectWikilinkRequests', () => {
  it('collects image embeds and note links once per distinct target', () => {
    const source = [
      '![[diagram.png]]',
      '![[diagram.png|Architecture]]',
      '[[Note]]',
      '[[Note|Alias]]',
      '[[Note#Intro|Jump]]',
      '[[Guide#Intro]]',
      '![[Note]]',
      '![[https://example.com/a.png]]',
      '[[https://example.com/note]]',
      '[[#OnlyHeading]]',
      '![[diagram.png#fragment]]',
    ].join('\n')
    expect(collectWikilinkRequests(source)).toEqual([
      { key: 'embed:diagram.png', kind: 'embed', target: 'diagram.png' },
      { key: 'link:Note.md', kind: 'link', target: 'Note.md' },
      { key: 'link:Guide.md', kind: 'link', target: 'Guide.md' },
    ])
  })

  it('skips fenced blocks, inline code and backslash-escaped tokens', () => {
    const source = [
      'Inline `![[diagram.png]]` and `[[Note]]`.',
      '',
      '```md',
      '![[diagram.png]]',
      '[[Note]]',
      '```',
      '',
      '~~~',
      '[[Note]]',
      '~~~',
      '',
      '\\[[Note]] and \\![[diagram.png]] and !\\[[diagram.png]]',
      '',
      '[[Note]]',
    ].join('\n')
    expect(collectWikilinkRequests(source)).toEqual([
      { key: 'link:Note.md', kind: 'link', target: 'Note.md' },
    ])
  })
})

describe('rewriteMarkdownWikilinks', () => {
  it('renders images and links through ordinary markdown with labels and headings', () => {
    const source = [
      '![[diagram.png]]',
      '![[diagram.png|Architecture]]',
      '[[Note]]',
      '[[Note|Alias]]',
      '[[Guide#Intro]]',
      '[[Guide#Intro|Setup]]',
    ].join('\n')
    const resolved = mapsFor(source, {
      'diagram.png': '/ws/assets/diagram.png',
      'Note.md': '/ws/notes/Note.md',
      'Guide.md': '/ws/notes/Guide.md',
    })
    expect(rewriteMarkdownWikilinks(source, resolved)).toBe([
      '![diagram.png](</ws/assets/diagram.png>)',
      '![Architecture](</ws/assets/diagram.png>)',
      '[Note](</ws/notes/Note.md>)',
      '[Alias](</ws/notes/Note.md>)',
      '[Guide > Intro](</ws/notes/Guide.md#Intro>)',
      '[Setup](</ws/notes/Guide.md#Intro>)',
    ].join('\n'))
  })

  it('percent-encodes a resolved local path so both page bases can load it', () => {
    const source = '![[diagram.png|Architecture]]'
    const windows = mapsFor(source, { 'diagram.png': 'C:\\ws\\assets\\diagram.png' })
    const rendered = rewriteMarkdownWikilinks(source, windows)
    expect(rendered).toBe('![Architecture](<C%3A%5Cws%5Cassets%5Cdiagram.png>)')
    const destination = /^\S+\(<([^>]+)>\)$/.exec(rendered)?.[1] ?? ''
    const images = createMarkdownPathImages(
      { sessionId: 's1', cwd: 'C:\\ws' },
      'C:\\ws\\notes\\demo.md',
      'dsh-app://app/',
    )
    expect(images.resolve(destination)).toBe(
      'dsh-app://app/api/file?path=C%3A%5Cws%5Cassets%5Cdiagram.png',
    )
  })

  it('keeps code, escapes and unresolved tokens byte-for-byte literal', () => {
    const source = [
      'Inline `![[diagram.png]]` and `[[Note]]`.',
      '',
      '```md',
      '![[diagram.png]]',
      '[[Note]]',
      '```',
      '',
      '~~~',
      '[[Note]]',
      '~~~',
      '',
      '\\[[Note]] and \\![[diagram.png]] and !\\[[diagram.png]]',
      '',
      '[[Note]]',
    ].join('\n')
    const resolved = mapsFor(source, { 'Note.md': '/ws/notes/Note.md' })
    const out = rewriteMarkdownWikilinks(source, resolved)
    expect(out).toContain('Inline `![[diagram.png]]` and `[[Note]]`.')
    expect(out).toContain('```md\n![[diagram.png]]\n[[Note]]\n```')
    expect(out).toContain('~~~\n[[Note]]\n~~~')
    expect(out).toContain('\\[[Note]] and \\![[diagram.png]] and !\\[[diagram.png]]')
    expect(out.match(/\[Note\]\(/g)).toHaveLength(1)
    expect(out).not.toContain('![diagram.png]')
    expect(out).toContain('[Note](</ws/notes/Note.md>)')

    // No map / an unanswered key leaves the authored source untouched.
    expect(rewriteMarkdownWikilinks(source, undefined)).toBe(source)
    expect(rewriteMarkdownWikilinks(source, new Map())).toBe(source)
    expect(rewriteMarkdownWikilinks(source, mapsFor(source, {}))).toBe(source)
  })
})

describe('resolveWikilinkRequests', () => {
  it('resolves bare filenames through workspace search and notes with .md appended', async () => {
    const requests = collectWikilinkRequests([
      '![[diagram.png|A]]',
      '[[Note]]',
      '[[Note|Alias]]',
      '[[Folder/Guide]]',
    ].join('\n'))
    const search = vi.fn(async (_scope: SessionScope, query: string) => {
      switch (query) {
        case 'diagram.png':
          return result(['assets/diagram.png'])
        case 'Note.md':
          return result(['notes/Note.md'])
        case '/ws/Folder/Guide.md':
          return result(['/ws/Folder/Guide.md'])
        default:
          return result([])
      }
    })
    const resolved = await resolveWikilinkRequests(requests, { scope, docPath, search })
    expect(resolved.get('embed:diagram.png')).toBe('/ws/assets/diagram.png')
    expect(resolved.get('link:Note.md')).toBe('/ws/notes/Note.md')
    expect(resolved.get('link:Folder/Guide.md')).toBe('/ws/Folder/Guide.md')
    // One lookup per distinct target: the aliases share it.
    expect(search).toHaveBeenCalledTimes(3)
    expect(search.mock.calls.map(call => call[1]).sort()).toEqual([
      '/ws/Folder/Guide.md',
      'Note.md',
      'diagram.png',
    ])
  })

  it('matches a basename case-insensitively and ignores directory rows', async () => {
    const requests = collectWikilinkRequests('[[Note]]')
    const search = vi.fn(async () => result(['Notes/note.MD', 'notes'], ['notes']))
    const resolved = await resolveWikilinkRequests(requests, { scope, docPath, search })
    expect(resolved.get('link:Note.md')).toBe('/ws/Notes/note.MD')
  })

  it('leaves missing, ambiguous and truncated names unresolved', async () => {
    const requests = collectWikilinkRequests([
      '![[dup.png]]',
      '[[Dup]]',
      '![[cut.png]]',
      '[[Missing]]',
      '![[dir.png]]',
    ].join('\n'))
    const search = vi.fn(async (_scope: SessionScope, query: string) => {
      switch (query) {
        case 'dup.png':
          return result(['a/dup.png', 'b/dup.png'])
        case 'Dup.md':
          return result(['a/Dup.md', 'b/Dup.md'])
        case 'cut.png':
          return result(['assets/cut.png'], [], true)
        case 'dir.png':
          return result(['assets/dir.png'], ['assets/dir.png'])
        default:
          return result([])
      }
    })
    const resolved = await resolveWikilinkRequests(requests, { scope, docPath, search })
    expect(resolved.size).toBe(0)
  })

  it('resolves relative paths against the workspace root, with document-relative fallbacks', async () => {
    const requests = collectWikilinkRequests([
      '![[assets/root.png]]',
      '![[./local.png]]',
      '![[../shared/parent.png]]',
      '![[assets/fallback.png]]',
    ].join('\n'))
    const search = vi.fn(async (_scope: SessionScope, query: string) => {
      switch (query) {
        case '/ws/assets/root.png':
          return result(['/ws/assets/root.png'])
        case '/ws/notes/local.png':
          return result(['/ws/notes/local.png'])
        case '/ws/shared/parent.png':
          return result(['/ws/shared/parent.png'])
        case '/ws/notes/assets/fallback.png':
          return result(['/ws/notes/assets/fallback.png'])
        default:
          return result([])
      }
    })
    const resolved = await resolveWikilinkRequests(requests, { scope, docPath, search })
    expect(resolved.get('embed:assets/root.png')).toBe('/ws/assets/root.png')
    expect(resolved.get('embed:./local.png')).toBe('/ws/notes/local.png')
    expect(resolved.get('embed:../shared/parent.png')).toBe('/ws/shared/parent.png')
    expect(resolved.get('embed:assets/fallback.png')).toBe('/ws/notes/assets/fallback.png')
    // Workspace-root candidate is tried before the document-directory one for
    // a plain relative spelling, and the first hit wins.
    const queries = search.mock.calls.map(call => call[1])
    expect(queries).toContain('/ws/assets/root.png')
    expect(queries).not.toContain('/ws/notes/assets/root.png')
    expect(queries.indexOf('/ws/assets/fallback.png')).toBeLessThan(
      queries.indexOf('/ws/notes/assets/fallback.png'),
    )
  })

  it('normalizes Windows workspace and document-relative paths', async () => {
    const windowsScope: SessionScope = { sessionId: 's1', cwd: 'C:\\ws' }
    const requests = collectWikilinkRequests('![[diagram.png]]\n![[../assets/pic.png]]')
    const search = vi.fn(async (_scope: SessionScope, query: string) => {
      switch (query) {
        case 'diagram.png':
          return result(['assets/diagram.png'])
        case 'C:\\ws\\assets\\pic.png':
          return result(['C:\\ws\\assets\\pic.png'])
        default:
          return result([])
      }
    })
    const resolved = await resolveWikilinkRequests(requests, {
      scope: windowsScope,
      docPath: 'C:\\ws\\notes\\demo.md',
      search,
    })
    expect(resolved.get('embed:diagram.png')).toBe('C:\\ws\\assets\\diagram.png')
    expect(resolved.get('embed:../assets/pic.png')).toBe('C:\\ws\\assets\\pic.png')
  })

  it('keeps other resolutions when one search fails, and never searches without a base', async () => {
    const requests = collectWikilinkRequests('[[Broken]]\n[[Good]]\n![[diagram.png]]')
    const search = vi.fn(async (_scope: SessionScope, query: string) => {
      if (query === 'Broken.md')
        throw new Error('search failed')
      if (query === 'Good.md')
        return result(['notes/Good.md'])
      return result([])
    })
    const resolved = await resolveWikilinkRequests(requests, { scope, docPath, search })
    expect(resolved.get('link:Good.md')).toBe('/ws/notes/Good.md')
    expect(resolved.has('link:Broken.md')).toBe(false)

    const bareWithoutCwd = vi.fn(async () => result(['assets/diagram.png']))
    const noBase = await resolveWikilinkRequests(
      collectWikilinkRequests('![[diagram.png]]'),
      {
        scope: { sessionId: 's1' },
        docPath: 'notes/demo.md',
        search: bareWithoutCwd,
      },
    )
    expect(noBase.size).toBe(0)
    expect(bareWithoutCwd).not.toHaveBeenCalled()
  })

  it('honours an already-aborted signal without calling search', async () => {
    const controller = new AbortController()
    controller.abort()
    const search = vi.fn(async () => result(['assets/diagram.png']))
    const resolved = await resolveWikilinkRequests(
      collectWikilinkRequests('![[diagram.png]]'),
      {
        scope,
        docPath,
        search,
        signal: controller.signal,
      },
    )
    expect(resolved.size).toBe(0)
    expect(search).not.toHaveBeenCalled()
  })
})
