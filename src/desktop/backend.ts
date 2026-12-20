import type { Context } from '../shared/context-types.ts'
import type { DesktopModuleSystem, DsBotHostContext, DsBotLocaleLike } from './adapter.ts'
import { registerBuiltins } from '../client/builtins/index.ts'
import { setClueNoticeSink } from '../client/clues/insert.ts'
import { feishuClientLabels } from '../client/clues/locale-copy.ts'
import { notifyClue } from '../client/clues/notify.ts'
import { registerFeishuSourceClient } from '../client/clues/sources/feishu/index.tsx'
import { appDateTime } from '../client/clues/sources/feishu/time.ts'
import { registerGithubSourceClient } from '../client/clues/sources/github/index.tsx'
import { attachLocale, attachLocaleDicts, en, LOCALE_NS, zh } from '../client/locales/index.ts'
import { createBetterSidebarService } from '../client/service.ts'
import { api } from '../client/shell/api.ts'
import { loadChunk, revalidateChunksOnReactivate, setChunkModuleSystem } from '../client/shell/chunk-loader.ts'
import { registerImeGuard } from '../client/shell/ime-guard.ts'
import { awaitBootDecision } from '../client/shell/prefs.ts'
import { createSidebarStore } from '../client/shell/state.ts'
import { mountStyles } from '../client/shell/styles.ts'
import { createDesktopContext, resolveHostLocale } from './adapter.ts'

const LAZY_LOCALES = new Set(['ja', 'de', 'es', 'fr', 'pt', 'ru'])

export interface DesktopBackend {
  ctx: Context
  store: ReturnType<typeof createSidebarStore>
  service: ReturnType<typeof createBetterSidebarService>
  locale: DsBotLocaleLike
  dispose: () => void
}

function safeDispose(fn: unknown): void {
  if (typeof fn !== 'function')
    return
  try {
    (fn as () => void)()
  }
  catch (error) {
    console.error('[dsh-better-sidebar] desktop dispose failed', error)
  }
}

/**
 * Boot the sidebar client services once per DS Bot plugin activation.
 * Mirrors the DSH Web client entry's service/store/locale/chunk bootstrap,
 * minus the DSH-host-specific slot and overlay registrations which the
 * desktop entry owns through DS Bot's own slots.
 */
export function createDesktopBackend(hostCtx: DsBotHostContext, modules: DesktopModuleSystem): DesktopBackend {
  const locale = resolveHostLocale(hostCtx)
  attachLocale(locale)
  const disposers: Array<() => void> = []
  const push = (fn: unknown): void => {
    if (typeof fn === 'function')
      disposers.push(fn as () => void)
  }

  push(mountStyles())
  const store = createSidebarStore()
  const service = createBetterSidebarService(store)
  const { ctx, dispose: disposeContext } = createDesktopContext({
    hostCtx,
    locale,
    modules,
    service,
  })
  push(disposeContext)

  // Locale dictionaries: zh/en are built in; the remaining host languages
  // ride the lazy locale chunk through the plugin's own bundle route.
  push(locale.register(LOCALE_NS, 'zh', zh))
  push(locale.register(LOCALE_NS, 'en', en))
  {
    let disposed = false
    let offDicts: (() => void) | undefined
    const sync = (): void => {
      if (disposed || offDicts !== undefined)
        return
      const active = String(locale.getSnapshot().active ?? '').toLowerCase().split('-')[0]!
      if (!LAZY_LOCALES.has(active))
        return
      offDicts = () => {}
      void loadChunk('locale')
        .then((mod) => {
          if (disposed)
            return
          const dicts = mod.localeDicts as Record<string, Record<string, string>>
          attachLocaleDicts(dicts)
          const offs = Object.entries(dicts).map(([id, dict]) => locale.register(LOCALE_NS, id, dict))
          offDicts = () => {
            for (const off of offs) safeDispose(off)
          }
        })
        .catch(() => {
          offDicts = undefined
        })
    }
    setChunkModuleSystem(modules)
    try {
      void revalidateChunksOnReactivate()
    }
    catch (error) {
      console.error('[dsh-better-sidebar] desktop chunk revalidation failed', error)
    }
    sync()
    const unsubscribe = locale.subscribe(sync)
    push(() => {
      disposed = true
      if (typeof unsubscribe === 'function')
        unsubscribe()
      offDicts?.()
      attachLocaleDicts({})
      setChunkModuleSystem(undefined)
      attachLocale(undefined)
    })
  }

  // Registry, badge boundary, clue surfaces and IME guard; each effect owns
  // its own disposer just like the DSH Web client activation.
  push(service.agentCardBadges.dispose)
  push(registerBuiltins(ctx, service, service.agentCardBadges.Badges))
  setClueNoticeSink(notifyClue)
  push(() => {
    setClueNoticeSink(undefined)
  })
  try {
    push(registerGithubSourceClient(service.clues))
  }
  catch (error) {
    console.error('[dsh-better-sidebar] desktop github clue client failed', error)
  }
  try {
    push(registerFeishuSourceClient(service.clues, {
      labels: feishuClientLabels,
      formatDateTime: value => appDateTime(value),
      subscribe: listener => locale.subscribe(listener),
    }))
  }
  catch (error) {
    console.error('[dsh-better-sidebar] desktop feishu clue client failed', error)
  }
  try {
    push(registerImeGuard())
  }
  catch (error) {
    console.error('[dsh-better-sidebar] desktop IME guard failed', error)
  }
  push(() => {
    service.windowHost.dispose()
  })

  let disposed = false
  const applyDecision = (decision: { prefs: Parameters<typeof store.setPrefs>[0] }): void => {
    if (disposed)
      return
    store.setPrefs(decision.prefs)
  }
  void awaitBootDecision(api, applyDecision)
    .then((decision) => {
      if (disposed || decision === null)
        return
      applyDecision(decision)
    })
    .catch((error) => {
      console.error('[dsh-better-sidebar] desktop settings boot read failed', error)
    })

  const dispose = (): void => {
    if (disposed)
      return
    disposed = true
    for (const disposer of disposers.splice(0).reverse()) safeDispose(disposer)
  }
  return { ctx, store, service, locale, dispose }
}
