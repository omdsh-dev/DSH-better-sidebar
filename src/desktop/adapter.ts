/**
 * Adapter from the DS Bot desktop UI-plugin runtime context to the small
 * slice of the DSH client context the sidebar's React tree consumes.
 *
 * DS Bot's desktop frontend does not mount DSH Web's client module table or
 * its host sidebar services. It gives a `dsBot.ui` plugin a plain
 * `{ get, slot, style, effect }` context plus the prepared `sessions` /
 * `workspaces` / `uiSession` feeds. `createDesktopContext` mirrors only the
 * optional service probes the UI makes; anything unavailable stays undefined
 * so every feature keeps its own documented graceful fallback instead of
 * getting a half-implemented fake host.
 */
import type { Context } from '../shared/context-types.ts'

export interface DsBotLocaleLike {
  getSnapshot: () => { active: string, revision?: number }
  getLocale?: () => { active: string }
  subscribe: (listener: () => void) => () => void
  register: (namespace: string, languageOrBundle: unknown, dictionary?: unknown) => (() => void) | void
  bind?: (namespace: string) => (key: string, params?: Record<string, string | number>) => string
}

export interface DsBotHostContext {
  id?: string
  retryCount?: number
  get: (name: string) => unknown
  has?: (name: string) => boolean
  provide?: (name: string, value: unknown) => () => void
  slot?: (spec: unknown, component: unknown) => () => void
  style?: (css: string) => () => void
  theme?: (id: string, def: unknown) => unknown
  shape?: (id: string, def: unknown) => unknown
  effect?: (fn: () => void | (() => void)) => () => void
}

export interface DesktopModuleSystem {
  import: (specifier: string) => Promise<unknown>
}

export interface DesktopBackendOptions {
  hostCtx: DsBotHostContext
  locale: DsBotLocaleLike
  modules: DesktopModuleSystem
  service: unknown
}

function safeGet(hostCtx: DsBotHostContext, name: string): unknown {
  try {
    if (typeof hostCtx.get === 'function')
      return hostCtx.get(name)
  }
  catch {
    return undefined
  }
  return undefined
}

/** Use the host locale when it already exposes the DSH face, else a minimal fallback. */
export function resolveHostLocale(hostCtx: DsBotHostContext): DsBotLocaleLike {
  const candidate = safeGet(hostCtx, 'locale') as DsBotLocaleLike | undefined
  if (
    candidate !== undefined
    && candidate !== null
    && typeof candidate.getSnapshot === 'function'
    && typeof candidate.subscribe === 'function'
    && typeof candidate.register === 'function'
  ) {
    return candidate
  }
  const listeners = new Set<() => void>()
  const active = typeof navigator !== 'undefined' && typeof navigator.language === 'string' && navigator.language !== ''
    ? navigator.language
    : 'en'
  let revision = 0
  const dicts = new Map<string, Map<string, Record<string, string>>>()
  const fallback: DsBotLocaleLike = {
    getSnapshot: () => ({ active, revision }),
    getLocale: () => ({ active }),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    register: (namespace, languageOrBundle, dictionary) => {
      const add = (lang: string, dict: Record<string, string>): (() => void) => {
        let ns = dicts.get(namespace)
        if (ns === undefined) {
          ns = new Map()
          dicts.set(namespace, ns)
        }
        ns.set(lang, dict)
        revision += 1
        for (const listener of [...listeners]) {
          try {
            listener()
          }
          catch {
            // listener failure
          }
        }
        return () => {
          const map = dicts.get(namespace)
          if (map?.get(lang) === dict)
            map.delete(lang)
        }
      }
      if (typeof languageOrBundle === 'object' && languageOrBundle !== null && dictionary === undefined) {
        const entries = Object.entries(languageOrBundle as Record<string, Record<string, string>>)
          .filter(([, dict]) => dict !== null && typeof dict === 'object')
        const offs = entries.map(([lang, dict]) => add(lang, dict))
        return () => {
          for (const off of offs) off()
        }
      }
      return add(String(languageOrBundle), dictionary as Record<string, string>)
    },
    bind: namespace => (key, params) => {
      const map = dicts.get(namespace)
      const dict = map?.get(active) ?? map?.get(active.toLowerCase().split('-')[0]!) ?? map?.get('en')
      let text: string = dict?.[key] ?? key
      if (params !== undefined) {
        for (const [name, value] of Object.entries(params))
          text = text.replaceAll(`{${name}}`, String(value))
      }
      return text
    },
  }
  return fallback
}

function createEmptySource<T>(snapshot: T): {
  getSnapshot: () => T
  subscribe: (listener: () => void) => () => void
} {
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
  }
}

function createServices(hostCtx: DsBotHostContext, locale: DsBotLocaleLike, modules: DesktopModuleSystem) {
  const services = new Map<string, unknown>()
  const sessions = safeGet(hostCtx, 'sessions')
  const workspaces = safeGet(hostCtx, 'workspaces')
  const uiSession = safeGet(hostCtx, 'uiSession')
  services.set('locale', locale)
  services.set('modules', modules)
  const sessionFallback = {
    list: createEmptySource({
      ids: [],
      byId: {},
      phase: 'ready',
      projectionsBySession: {},
    }),
  }
  services.set('sessions', sessions ?? sessionFallback)
  services.set('workspaces', workspaces ?? {
    list: createEmptySource({ items: [], archivedSessionIds: [], pinnedSessionIds: [] }),
  })
  if (uiSession !== undefined)
    services.set('uiSession', uiSession)
  // DSH's Sidebar right controller is intentionally absent: DS Bot's own
  // right-panel tab strip owns the plugin pages (registered on
  // sidebar.right.pane.tab), and the desktop backend routes plugin page opens
  // there. Only file/editor workbench tabs land in the plugin store.
  const remote = {
    $on: () => () => {},
  }
  services.set('remote', remote)
  services.set('connection', {
    status: 'connected',
    on: () => () => {},
    getSnapshot: () => ({ state: 'connected' }),
  })
  services.set('slots', {
    register: () => () => {},
    inject: () => () => {},
    entries: () => [],
    spec: () => undefined,
  })
  // Forward optional host-provided services when DS Bot has them.
  const optional = [
    'jobs',
    'webTerminals',
    'inputTriggers',
    'conversation',
    'theme',
    'layout',
    'pluginNavigation',
    'desktopWindow',
  ]
  for (const name of optional) {
    const value = safeGet(hostCtx, name)
    if (value !== undefined)
      services.set(name, value)
  }
  return services
}

/**
 * Create a Cordis-shaped client context for the desktop tree.
 * @param options - host context, locale adapter, module table and service.
 * @returns the adapted context plus a disposer for registered effects.
 */
export function createDesktopContext(options: DesktopBackendOptions): {
  ctx: Context
  dispose: () => void
} {
  const { hostCtx, locale, modules, service } = options
  const services = createServices(hostCtx, locale, modules)
  services.set('betterSidebar', service)
  if (services.get('uiSession') === undefined)
    services.set('uiSession', { adapter: {} })
  const cleanups: Array<() => void> = []
  const events = new Map<string, Set<(...args: unknown[]) => void>>()

  const get = (name: string): unknown => {
    if (services.has(name))
      return services.get(name)
    if (name.startsWith('remote.')) {
      const ns = name.slice('remote.'.length)
      const remote = services.get('remote') as Record<string, unknown> | undefined
      return remote?.[ns]
    }
    return safeGet(hostCtx, name)
  }

  const has = (name: string): boolean => get(name) !== undefined

  const provide = (name: string, value: unknown): (() => void) => {
    const previous = services.get(name)
    services.set(name, value)
    return () => {
      if (services.get(name) !== value)
        return
      if (previous === undefined)
        services.delete(name)
      else
        services.set(name, previous)
    }
  }

  let disposed = false
  const addCleanup = (fn: (() => void) | void): (() => void) => {
    if (typeof fn !== 'function')
      return () => {}
    if (disposed) {
      try {
        fn()
      }
      catch {
        // late cleanup
      }
      return () => {}
    }
    let ran = false
    const once = (): void => {
      if (ran)
        return
      ran = true
      const index = cleanups.indexOf(once)
      if (index >= 0)
        cleanups.splice(index, 1)
      try {
        fn()
      }
      catch (error) {
        console.error('[dsh-better-sidebar] desktop cleanup failed', error)
      }
    }
    cleanups.push(once)
    return once
  }

  const effect = (fn: () => void | (() => void)): (() => void) => {
    let result: void | (() => void)
    try {
      result = fn()
    }
    catch (error) {
      console.error('[dsh-better-sidebar] desktop effect failed', error)
      return () => {}
    }
    const cleanup = typeof result === 'function'
      ? result
      : undefined
    return addCleanup(cleanup)
  }

  const ctx = {
    id: hostCtx.id ?? 'ds-bot:better-sidebar',
    get,
    has,
    provide,
    slots: services.get('slots'),
    locale,
    sessions: services.get('sessions'),
    workspaces: services.get('workspaces'),
    modules,
    remote: services.get('remote'),
    connection: services.get('connection'),
    effect,
    inject: (deps: readonly string[], callback: (ctx: unknown) => unknown): (() => void) => {
      if (!deps.every(dep => has(dep)))
        return () => {}
      try {
        const result = callback(ctx)
        if (typeof result === 'function')
          return addCleanup(result as () => void)
      }
      catch (error) {
        console.error('[dsh-better-sidebar] desktop inject callback failed', error)
      }
      return () => {}
    },
    on: (name: string, listener: (...args: unknown[]) => void): (() => void) => {
      let set = events.get(name)
      if (set === undefined) {
        set = new Set()
        events.set(name, set)
      }
      set.add(listener)
      return () => {
        set?.delete(listener)
      }
    },
    once: (name: string, listener: (...args: unknown[]) => void): (() => void) => {
      const off = ctx.on(name, (...args: unknown[]) => {
        off()
        listener(...args)
      })
      return off
    },
    emit: (name: string, ...args: unknown[]): void => {
      const activeListeners = [
        ...(events.get(name) ?? []),
      ]
      for (const listener of activeListeners) {
        try {
          listener(...args)
        }
        catch (error) {
          console.error('[dsh-better-sidebar] desktop event listener failed', error)
        }
      }
    },
    logger: {
      info: (...args: unknown[]) => console.info('[dsh-better-sidebar]', ...args),
      warn: (...args: unknown[]) => console.warn('[dsh-better-sidebar]', ...args),
      error: (...args: unknown[]) => console.error('[dsh-better-sidebar]', ...args),
      debug: (...args: unknown[]) => console.debug('[dsh-better-sidebar]', ...args),
    },
    // Keep the services reachable through both ctx.get(name) and direct reads.
    betterSidebar: service,
    uiSession: services.get('uiSession'),
    sidebarRight: undefined,
    sidebarRightTabs: undefined,
    inputTriggers: services.get('inputTriggers'),
    jobs: services.get('jobs'),
    webTerminals: services.get('webTerminals'),
    pluginNavigation: services.get('pluginNavigation'),
    desktopWindow: services.get('desktopWindow'),
    theme: services.get('theme'),
    layout: services.get('layout'),
    conversation: services.get('conversation'),
  } as unknown as Context

  const dispose = (): void => {
    if (disposed)
      return
    disposed = true
    for (const cleanup of cleanups.splice(0).reverse()) {
      try {
        cleanup()
      }
      catch (error) {
        console.error('[dsh-better-sidebar] desktop cleanup failed', error)
      }
    }
  }
  return { ctx, dispose }
}
