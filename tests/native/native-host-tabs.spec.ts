/**
 * The host tab-type catalog behind the 侧边栏内容 settings grid (#874).
 *
 * The settings grid used to enumerate this plugin's own registry only, so the
 * host's terminal / browser / files pages were invisible there. The catalog
 * reads `ctx.sidebarRightTabs.entries()` and keeps ONLY the PAGE types this
 * plugin does not own: a plugin-owned registration already has its own switch,
 * and a duplicate row would list the same page twice, while a type that
 * declares resource patterns is a file viewer rather than sidebar content. A
 * type's guide card supplies the human copy; a page type without one is titled
 * the way the host titles its own page address (`sidebar://<kind>`).
 */
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { createHostTabCatalog } from '../../src/client/native/host-tabs.ts'

/** The registry slice the catalog reads, with a mutable entry list. */
function registryOf(entries: Array<{
  id: string
  kind: string
  title: (address: string) => string
  /** Resource globs: a viewer type declares them, a page type omits them. */
  patterns?: readonly string[]
  guide?: Array<{ id: string, kind: string, providerId: string, title: () => string, description?: () => string, icon?: (props: { size?: number }) => unknown }>
}>): { registry: Record<string, unknown>, listeners: Set<() => void>, replace: (next: typeof entries) => void } {
  let current = entries
  const listeners = new Set<() => void>()
  const registry = {
    entries: () => current,
    guide: () => current.flatMap(definition => definition.guide ?? []),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
  return {
    registry,
    listeners,
    replace: (next) => { current = next; for (const listener of listeners) listener() },
  }
}

/** A client context whose `inject` hands the registry straight to the callback. */
function ctxOf(registry: Record<string, unknown> | undefined): { ctx: unknown, disposed: () => boolean } {
  let disposed = false
  const ctx = {
    inject: (_deps: readonly string[], callback: (injected: { get: (name: string) => unknown }) => unknown) => {
      const cleanup = callback({
        get: () => registry,
      })
      return {
        dispose: () => {
          disposed = true; if (typeof cleanup === 'function')
            cleanup()
        },
      }
    },
  }
  return {
    ctx,
    disposed: () => disposed,
  }
}

describe('createHostTabCatalog', () => {
  it('lists the host types and drops this plugin\'s own registrations', () => {
    const { registry } = registryOf([
      {
        id: 'dsh-client-ui-sidebar-terminal',
        kind: 'terminal',
        title: () => 'Terminal',
      },
      {
        id: 'dsh-better-sidebar:git',
        kind: 'git',
        title: () => 'Git',
      },
      {
        id: 'dsh-better-sidebar:files',
        kind: 'files',
        title: () => 'Files',
      },
      {
        id: 'dsh-remote:file',
        kind: 'dsh-remote:file',
        title: () => 'Remote file',
      },
      // A host VIEWER type: its resource globs make it file-preview inventory,
      // not a page the content grid should offer.
      {
        id: 'dsh-client-ui-sidebar-documentpreview',
        kind: 'text',
        title: () => 'Text',
        patterns: ['*.md'],
      },
    ])
    const { ctx } = ctxOf(registry)
    const { catalog, dispose } = createHostTabCatalog(ctx as never)
    // The plugin's own `files` takeover hides the builtin, so the built-in is
    // not listed either — the editor card owns that page.
    expect(catalog.getSnapshot().map(entry => entry.kind)).toEqual(['terminal', 'dsh-remote:file'])
    expect(catalog.getSnapshot().map(entry => entry.providerId)).toEqual([
      'dsh-client-ui-sidebar-terminal',
      'dsh-remote:file',
    ])
    dispose()
  })

  it('prefers a type\'s guide card copy for the title and icon', () => {
    const icon = (props: { size?: number }) => createElement('svg', { 'data-icon': 'terminal', 'width': props.size })
    const { registry } = registryOf([
      {
        id: 'dsh-client-ui-sidebar-terminal',
        kind: 'terminal',
        title: () => 'Terminal page',
        guide: [
          {
            id: 'new-terminal',
            kind: 'terminal',
            providerId: 'dsh-client-ui-sidebar-terminal',
            title: () => 'New terminal',
            description: () => 'Open a shell',
            icon,
          },
        ],
      },
    ])
    const { ctx } = ctxOf(registry)
    const { catalog, dispose } = createHostTabCatalog(ctx as never)
    const [entry] = catalog.getSnapshot()
    expect(entry?.title()).toBe('New terminal')
    expect(entry?.icon).toBe(icon)
    dispose()
  })

  it('titles a type by its kind when its guide card title throws', () => {
    const { registry } = registryOf([
      {
        id: 'host-with-broken-guide',
        kind: 'broken',
        title: () => 'Broken page',
        guide: [
          {
            id: 'broken',
            kind: 'broken',
            providerId: 'host-with-broken-guide',
            title: () => { throw new Error('host bug') },
          },
        ],
      },
    ])
    const { catalog, dispose } = createHostTabCatalog(ctxOf(registry).ctx as never)
    // Host copy must never take the settings page down: the kind is the fallback.
    expect(catalog.getSnapshot()[0]?.title()).toBe('broken')
    dispose()
  })

  it('titles a page type without a guide card from its own page address', () => {
    const seen: string[] = []
    const { registry } = registryOf([
      {
        id: 'dsh-client-ui-sidebar-plan',
        kind: 'plan',
        title: (address: string) => { seen.push(address); return 'Plan' },
      },
    ])
    const { ctx } = ctxOf(registry)
    const { catalog, dispose } = createHostTabCatalog(ctx as never)
    expect(catalog.getSnapshot()[0]?.title()).toBe('Plan')
    // The host mints `sidebar://<kind>` for a kind-opened page.
    expect(seen).toEqual(['sidebar://plan'])
    dispose()
  })

  it('keeps an empty snapshot for a type whose title throws, and for no registry', () => {
    const { registry } = registryOf([
      {
        id: 'broken',
        kind: 'broken',
        title: () => { throw new Error('host bug') },
      },
    ])
    const first = createHostTabCatalog(ctxOf(registry).ctx as never)
    expect(first.catalog.getSnapshot()[0]?.title()).toBe('broken')
    first.dispose()
    const second = createHostTabCatalog(ctxOf(undefined).ctx as never)
    expect(second.catalog.getSnapshot()).toEqual([])
    second.dispose()
  })

  it('republishes on registry changes and stops after dispose', () => {
    const live = registryOf([
      {
        id: 'dsh-client-ui-sidebar-terminal',
        kind: 'terminal',
        title: () => 'Terminal',
      },
    ])
    const { ctx } = ctxOf(live.registry)
    const { catalog, dispose } = createHostTabCatalog(ctx as never)
    const reads: string[][] = []
    const unsubscribe = catalog.subscribe(() => {
      reads.push(catalog.getSnapshot().map(entry => entry.kind))
    })
    live.replace([
      {
        id: 'dsh-client-ui-sidebar-terminal',
        kind: 'terminal',
        title: () => 'Terminal',
      },
      {
        id: 'dsh-client-ui-sidebar-browser',
        kind: 'browser',
        title: () => 'Browser',
      },
    ])
    expect(reads).toEqual([
      ['terminal', 'browser'],
    ])
    unsubscribe()
    dispose()
    live.replace([])
    expect(reads).toHaveLength(1)
    expect(live.listeners.size).toBe(0)
  })
})
