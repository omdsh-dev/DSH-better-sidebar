import type { Context } from '../shared/context-types.ts'
import type { DesktopModuleSystem, DsBotHostContext, DsBotLocaleLike } from './adapter.ts'
import type { DesktopTabKind } from './native-tabs.ts'
import { createElement } from 'react'
import { cluesTab } from '../client/builtins/clues.tsx'
import { builtinTabs } from '../client/builtins/tabs.tsx'
import { builtinViewers } from '../client/builtins/viewers.tsx'
import { setClueNoticeSink } from '../client/clues/insert.ts'
import { feishuClientLabels } from '../client/clues/locale-copy.ts'
import { notifyClue } from '../client/clues/notify.ts'
import { registerFeishuSourceClient } from '../client/clues/sources/feishu/index.tsx'
import { appDateTime } from '../client/clues/sources/feishu/time.ts'
import { registerGithubSourceClient } from '../client/clues/sources/github/index.tsx'
import { attachLocale, attachLocaleDicts, en, isZh, LOCALE_NS, t, zh } from '../client/locales/index.ts'
import { createBetterSidebarService } from '../client/service.ts'
import { api } from '../client/shell/api.ts'
import { loadChunk, revalidateChunksOnReactivate, setChunkModuleSystem } from '../client/shell/chunk-loader.ts'
import { registerImeGuard } from '../client/shell/ime-guard.ts'
import { awaitBootDecision } from '../client/shell/prefs.ts'
import { allLeaves, createSidebarStore } from '../client/shell/state.ts'
import { mountStyles } from '../client/shell/styles.ts'
import { createDesktopContext, resolveHostLocale } from './adapter.ts'
import { IconChevronLeftOutlineRegular } from './icons.generated.tsx'
import { dsBotTabId, NATIVE_TAB_KIND_BY_TYPE } from './native-tabs.ts'

const LAZY_LOCALES = new Set(['ja', 'de', 'es', 'fr', 'pt', 'ru'])

/**
 * DS Bot owns Side Chat and the terminal natively in its own right panel.
 * Registering the plugin's DSH-Web-only descriptors would list duplicate,
 * conflicting pages in the Side card settings inventory, so the desktop
 * backend leaves them out entirely.
 */
const DS_BOT_OWNED_TABS = new Set(['sidechat', 'terminal-bottom'])

export interface DesktopBackend {
  ctx: Context
  store: ReturnType<typeof createSidebarStore>
  service: ReturnType<typeof createBetterSidebarService>
  locale: DsBotLocaleLike
  /** Track the DS Bot actions object supplied to mounted right-panel tabs. */
  attachHostActions: (actions: unknown) => () => void
  dispose: () => void
}

interface DsBotHostActions {
  setRightPanelTab?: (tabId: string) => void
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

  // DS Bot's native tabs own the top-level pages. Route plugin opens for those
  // pages to the matching DS Bot tab (and file opens to the files tab) instead
  // of opening a second, nested tab strip inside the plugin's own workbench.
  const attachedActions = new Map<symbol, DsBotHostActions | undefined>()
  let currentActions: DsBotHostActions | undefined
  const attachHostActions = (actions: unknown): (() => void) => {
    const owner = Symbol('ds-bot-actions')
    attachedActions.set(owner, actions as DsBotHostActions | undefined)
    currentActions = actions as DsBotHostActions | undefined
    return () => {
      attachedActions.delete(owner)
      if (attachedActions.size === 0) {
        currentActions = undefined
        return
      }
      currentActions = [
...attachedActions.values(),
].at(-1)
    }
  }
  const revealDesktopTab = (kind: DesktopTabKind): boolean => {
    const setTab = currentActions?.setRightPanelTab
    if (typeof setTab !== 'function')
      return false
    try {
      setTab(dsBotTabId(kind))
      return true
    }
    catch (error) {
      console.error('[dsh-better-sidebar] DS Bot tab switch failed:', error)
      return false
    }
  }
  const originalOpenTab = service.openTab
  const fileNameOf = (path: string): string => {
    const at = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
    return at === -1
? path
: path.slice(at + 1)
  }
  const editorTabOf = (sessionId: string) => {
    const state = store.getSessionState(sessionId)
    if (state === undefined)
      return undefined
    return allLeaves(state.bottomSplits)
      .flatMap(leaf => leaf.tabs)
      .find(tab => tab.type === 'editor')
  }
  /**
   * DS Bot's Files native tab is one in-place file window: opening a file
   * switches that window's path instead of spawning extra tabs/workbenches.
   * Ensure the path-less editor tab exists, then patch its path/title.
   */
  const openEditorInPlace = (sessionId: string | undefined, path: string | undefined, title?: string): void => {
    const targetSessionId = sessionId ?? store.getSnapshot().sessionId
    if (targetSessionId === undefined)
      return
    let tabId = editorTabOf(targetSessionId)?.id
    if (tabId === undefined) {
      originalOpenTab({
        type: 'editor',
        title: t('files'),
        target: 'bottom',
        meta: { treeOpen: false },
      }, { sessionId: targetSessionId })
      tabId = editorTabOf(targetSessionId)?.id ?? 'editor'
    }
    if (path === undefined || path === '') {
      service.updateTab(tabId, {
path: '',
title: title ?? t('files'),
meta: { treeOpen: false },
}, targetSessionId)
      return
    }
    service.updateTab(tabId, { path, title: title ?? fileNameOf(path) }, targetSessionId)
  }
  service.openTab = (seed, scope) => {
    const nativeKind = NATIVE_TAB_KIND_BY_TYPE[seed.type]
    if (nativeKind !== undefined) {
      if (!service.isTabEnabled(seed.type))
        return
      if (seed.reveal !== false)
        revealDesktopTab(nativeKind)
      return
    }
    if (seed.type === 'sidechat' || seed.type === 'terminal-bottom')
      return
    if (seed.type === 'editor') {
      if (!service.isTabEnabled('editor'))
        return
      openEditorInPlace(scope?.sessionId, seed.path, seed.title)
      if (seed.reveal !== false)
        revealDesktopTab('files')
      return
    }
    originalOpenTab(seed, scope)
    if (seed.type === 'diff' && seed.reveal !== false)
      revealDesktopTab('files')
  }
  service.openFile = (scope, path, title, _options) => {
    openEditorInPlace(scope.sessionId, path, title)
    revealDesktopTab('files')
  }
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
  {
    const builtinDisposers: Array<() => void> = []
    for (const tab of [
...builtinTabs(ctx, service.agentCardBadges.Badges),
cluesTab,
]) {
      if (DS_BOT_OWNED_TABS.has(tab.id))
        continue
      builtinDisposers.push(service.registerTab(tab))
    }
    for (const viewer of builtinViewers())
      builtinDisposers.push(service.registerFileViewer(viewer))
    push(() => {
      for (const dispose of builtinDisposers.splice(0).reverse()) safeDispose(dispose)
    })
  }
  push(service.registerTabAction({
    id: 'dsh-better-sidebar:desktop-files-home',
    label: '',
    title: () => isZh()
? '返回文件树'
: 'Back to files',
    icon: size => createElement(IconChevronLeftOutlineRegular, { size }),
    order: -10,
    when: context => context.tabType === 'editor' && context.path !== '',
    run: (context) => {
      service.updateTab(context.tabId, {
        path: '',
        title: t('files'),
        meta: { treeOpen: false },
      }, context.sessionId)
    },
  }))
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
  return {
ctx,
store,
service,
locale,
attachHostActions,
dispose,
}
}
