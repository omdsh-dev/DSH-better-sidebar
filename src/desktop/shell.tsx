import type { ReactNode } from 'react'
import type { DropZone, SidebarStore, SidebarTab } from '../client/shell/state.ts'
import type { TabDragPayload } from '../client/shell/tab-bar.tsx'
import type { WorkbenchActions } from '../client/shell/workbench.tsx'
import type { Context } from '../shared/context-types.ts'
import type { DsBotLocaleLike } from './adapter.ts'
import type { DesktopBackend } from './backend.ts'
import type { DesktopTabKind } from './native-tabs.ts'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { confirmDiscardDraft } from '../client/editor/editor-dirty.ts'
import { createOpenInApp } from '../client/explorer/open-in-app.ts'
import { isZh, localeSignature, t } from '../client/locales/index.ts'
import { RenderBoundary } from '../client/shell/render-boundary.tsx'
import { useSessionScope } from '../client/shell/session-scope.ts'
import { SideCardSection } from '../client/shell/side-card-section.tsx'
import { allLeaves, isUnread, leafWithTab, moveTab, moveTabToEdge, openDiffTab, resizeSplitIn, toggleExpanded } from '../client/shell/state.ts'
import { TabContent } from '../client/shell/tab-content.tsx'
import { useSessionRoot } from '../client/shell/use-session-root.ts'
import { Workbench } from '../client/shell/workbench.tsx'
import { appendPathToConversation } from '../client/sidechat/path-in-chat.ts'
import { referenceInChat as referenceInChatShared } from '../client/sidechat/reference-in-chat.ts'
import { WindowHost } from '../client/windows/index.ts'
import css from './desktop.module.css'
import { DESKTOP_TAB_BY_KIND, dsBotTabId } from './native-tabs.ts'
import './tokens.css'

function injectUserCss(attr: string, id: string, cssText: string): HTMLStyleElement {
  const tag = document.createElement('style')
  tag.setAttribute(attr, id)
  tag.textContent = cssText
  document.head.appendChild(tag)
  return tag
}

function useLocaleRevision(locale: DsBotLocaleLike): string {
  const subscribe = useCallback((callback: () => void) => locale.subscribe(callback), [locale])
  const getSnapshot = useCallback(() => `${locale.getSnapshot().active}:${localeSignature()}`, [locale])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

function revealDesktopTab(actions: unknown, kind: DesktopTabKind): void {
  const setTab = (actions as { setRightPanelTab?: (tabId: string) => void } | undefined)?.setRightPanelTab
  if (typeof setTab !== 'function')
    return
  try {
    setTab(dsBotTabId(kind))
  }
  catch (error) {
    console.error('[dsh-better-sidebar] DS Bot tab switch failed:', error)
  }
}

interface DesktopTabProps {
  ctx: Context
  store: SidebarStore
  service: DesktopBackend['service']
  locale: DsBotLocaleLike
  kind: DesktopTabKind
  sessionId?: string | undefined
  visible?: boolean
  actions?: unknown
}

/**
 * Shared session/scope/callback wiring for every DS Bot native plugin tab.
 * Each tab sets the active DS Bot session on the shared plugin store and
 * resolves the same scope, reference/append helpers and draft-safe tab
 * actions the DSH Web shell uses.
 */
function useDesktopSession(props: DesktopTabProps) {
  const { ctx, store, service, locale, sessionId, visible = true } = props
  const localeRevision = useLocaleRevision(locale)
  void localeRevision
  const [tabsVersion, setTabsVersion] = useState(0)
  useEffect(() => service.subscribe(() => setTabsVersion(version => version + 1)), [service])

  const subscribeStore = useCallback((callback: () => void) => store.subscribe(callback), [store])
  const getStoreSnapshot = useCallback(() => store.getSnapshot(), [store])
  const snapshot = useSyncExternalStore(subscribeStore, getStoreSnapshot, getStoreSnapshot)

  useEffect(() => {
    store.setSession(sessionId)
  }, [sessionId, store])

  const state = snapshot.state
  const activeSessionId = snapshot.sessionId
  const panelVisible = visible !== false
  const hasSession = sessionId !== undefined && sessionId !== ''
  const sessionReady = hasSession && activeSessionId === sessionId
  const cwd = useSessionRoot(ctx, sessionReady ? activeSessionId : undefined, {
    visible: panelVisible && sessionReady,
  })
  const shellScope = useSessionScope(sessionReady ? activeSessionId : undefined, cwd)

  const customCss = snapshot.prefs.customCss
  useEffect(() => {
    const tags: HTMLStyleElement[] = []
    if (customCss !== '')
      tags.push(injectUserCss('data-dsh-custom-css', 'custom', customCss))
    return () => {
      for (const tag of tags) tag.remove()
    }
  }, [customCss])

  const referenceInChat = useCallback((path: string, isDir: boolean): void => {
    if (activeSessionId === undefined)
      return
    referenceInChatShared(ctx, activeSessionId, path, isDir)
  }, [ctx, activeSessionId])

  const addToConversation = useCallback((path: string): void => {
    if (activeSessionId === undefined)
      return
    appendPathToConversation(ctx, activeSessionId, path)
  }, [ctx, activeSessionId])

  const openInApp = useMemo(() => createOpenInApp(ctx), [ctx])
  const revealTabFile = useCallback((path: string): void => {
    void openInApp.reveal(path)
      .then((ok) => {
        if (!ok)
          console.error(`[dsh-better-sidebar] reveal in file manager failed: ${path}`)
      })
      .catch((error: unknown) => {
        console.error('[dsh-better-sidebar] reveal in file manager error:', error)
      })
  }, [openInApp])

  const jumpToChild = useCallback((childSessionId: string): void => {
    const hostActions = props.actions as {
      openAgentSession?: (id: string) => void
      openTeamSession?: (input: { id: string, target: string }) => void
    } | undefined
    if (typeof hostActions?.openAgentSession === 'function') {
      hostActions.openAgentSession(childSessionId)
      return
    }
    if (typeof hostActions?.openTeamSession === 'function') {
      hostActions.openTeamSession({ id: childSessionId, target: childSessionId })
      return
    }
    console.warn('[dsh-better-sidebar] DS Bot host has no session-jump action for', childSessionId)
  }, [props.actions])

  return {
    localeRevision,
    tabsVersion,
    snapshot,
    state,
    activeSessionId,
    panelVisible,
    hasSession,
    sessionReady,
    cwd,
    shellScope,
    referenceInChat,
    addToConversation,
    revealTabFile,
    jumpToChild,
  }
}

function emptyMessage(): string {
  return isZh()
    ? '请选择一个会话后使用侧边卡片'
    : 'Select a conversation to use Side card'
}

/**
 * One plugin page rendered directly inside a DS Bot native right-panel tab.
 * DS Bot's own tab strip owns switching/closing/dragging between pages, so
 * this view renders the page body only (no nested + menu or tab strip).
 */
export function DesktopFeatureTab(props: DesktopTabProps): ReactNode {
  const { ctx, store, kind, actions } = props
  const shell = useDesktopSession(props)
  const definition = DESKTOP_TAB_BY_KIND[kind]
  const tab = useMemo<SidebarTab>(() => {
    void shell.localeRevision
    return {
      id: `desktop:${kind}`,
      type: definition.type,
      title: t(definition.labelKey),
    }
  }, [definition, kind, shell.localeRevision])

  const onOpenDiff = useCallback((diffTab: SidebarTab): void => {
    const current = store.getSnapshot().state
    if (current !== undefined) {
      const paneId = current.activePane ?? allLeaves(current.bottomSplits)[0]?.id ?? ''
      store.reduce(state => openDiffTab(state, paneId, diffTab))
    }
    revealDesktopTab(actions, 'files')
  }, [store, actions])

  if (!shell.hasSession) {
    return (
      <div className={css.shell} data-better-sidebar-desktop="empty" data-desktop-tab={kind}>
        <div className={css.empty}>{emptyMessage()}</div>
      </div>
    )
  }
  if (!shell.sessionReady || shell.state === undefined || shell.activeSessionId === undefined || shell.shellScope === undefined || shell.cwd === undefined)
    return <div className={css.shell} data-better-sidebar-desktop="loading" data-desktop-tab={kind} />

  return (
    <div
      className={css.shell}
      data-better-sidebar-desktop="tab"
      data-desktop-tab={kind}
      data-visible={shell.panelVisible ? 'true' : 'false'}
    >
      <div className={css.feature}>
        <RenderBoundary className={css.boundaryError}>
          <TabContent
            tab={tab}
            paneId="desktop-feature"
            sessionId={shell.activeSessionId}
            cwd={shell.cwd}
            expanded={shell.state.expanded}
            revealed={shell.state.revealed ?? []}
            onToggleDir={(path) => {
              store.reduce(state => toggleExpanded(state, path))
            }}
            onReferenceFile={shell.referenceInChat}
            onAddToConversation={shell.addToConversation}
            ctx={ctx}
            store={store}
            visible={shell.panelVisible}
            onSubagentJump={shell.jumpToChild}
            onOpenDiff={onOpenDiff}
            localeRevision={shell.localeRevision}
            tabsVersion={shell.tabsVersion}
          />
        </RenderBoundary>
      </div>
    </div>
  )
}

/**
 * The Files page as a DS Bot native tab: the plugin's own editor workbench
 * (file explorer + open file/preview tabs) seeded with its path-less home tab
 * so opening the tab immediately shows the workspace tree. Other plugin pages
 * are native DS Bot tabs, not nested tabs here.
 */
export function DesktopFilesTab(props: DesktopTabProps): ReactNode {
  const { ctx, store, service } = props
  const shell = useDesktopSession(props)

  const hasFileTab = shell.state === undefined
    ? false
    : allLeaves(shell.state.bottomSplits).some(leaf => leaf.tabs.some(tab => tab.type === 'editor' || tab.type === 'diff'))

  useEffect(() => {
    if (!shell.panelVisible || !shell.sessionReady || shell.state === undefined || shell.shellScope === undefined || hasFileTab)
      return
    if (!service.isTabEnabled('editor'))
      return
    const descriptor = service.getTab('editor')
    const title = descriptor === undefined
      ? t('files')
      : (typeof descriptor.title === 'function'
? descriptor.title()
: descriptor.title)
    service.openTab({ type: 'editor', title, target: 'bottom' }, shell.shellScope)
  }, [
    shell.panelVisible,
    shell.sessionReady,
    shell.state,
    shell.shellScope,
    hasFileTab,
    service,
  ])

  const newTabOptions = useMemo(() => {
    void shell.localeRevision
    if (shell.state === undefined || shell.shellScope === undefined)
      return []
    const descriptor = service.getTab('editor')
    if (descriptor === undefined || !service.isTabEnabled('editor'))
      return []
    const title = typeof descriptor.title === 'function'
? descriptor.title()
: descriptor.title
    return [
{
      id: 'editor',
      label: title,
      icon: typeof descriptor.icon === 'function'
? descriptor.icon(14)
: descriptor.icon,
    },
]
  }, [
shell.state,
shell.shellScope,
shell.localeRevision,
service,
])

  const actionsMemo: WorkbenchActions = useMemo(() => ({
    closeTab: (_paneId, tabId) => {
      if (!confirmDiscardDraft(tabId, t('closeUnsavedConfirm'), shell.activeSessionId))
        return
      ctx.get('betterSidebar')?.closeTab(tabId, shell.shellScope)
    },
    activateTab: (_paneId, tabId) => {
      ctx.get('betterSidebar')?.activateTab(tabId, shell.shellScope)
    },
    focusPane: (paneId) => {
      store.reduce(s => ({ ...s, activePane: paneId }))
    },
    moveTabToEdge: (payload: TabDragPayload, toPane: string, zone: DropZone) => {
      store.reduce(s => moveTabToEdge(s, payload.paneId, payload.tabId, toPane, zone))
    },
    moveTabBefore: (payload: TabDragPayload, toPane: string, beforeTabId: string) => {
      store.reduce((s) => {
        let index = -1
        const source = leafWithTab(s.bottomSplits, beforeTabId)
        if (source !== undefined && source.id === toPane)
          index = source.tabs.findIndex(tab => tab.id === beforeTabId)
        return moveTab(s, payload.paneId, payload.tabId, toPane, index)
      })
    },
    resizeSplit: (splitId, index, deltaFrac) => {
      store.reduce(s => resizeSplitIn(s, splitId, index, deltaFrac))
    },
  }), [
    store,
    ctx,
    shell.activeSessionId,
    shell.shellScope,
  ])

  if (!shell.hasSession) {
    return (
      <div className={css.shell} data-better-sidebar-desktop="empty" data-desktop-tab="files">
        <div className={css.empty}>{emptyMessage()}</div>
      </div>
    )
  }
  if (!shell.sessionReady || shell.state === undefined || shell.activeSessionId === undefined || shell.shellScope === undefined || shell.cwd === undefined)
    return <div className={css.shell} data-better-sidebar-desktop="loading" data-desktop-tab="files" />

  const state = shell.state
  const activeSessionId = shell.activeSessionId
  const cwd = shell.cwd
  const panelVisible = shell.panelVisible
  const shellScope = shell.shellScope

  const onNewTab = (optionId: string): void => {
    const descriptor = service.getTab(optionId)
    if (descriptor === undefined)
      return
    const title = typeof descriptor.title === 'function'
? descriptor.title()
: descriptor.title
    service.openTab({ type: optionId, title, target: 'bottom' }, shellScope)
  }

  const tabIconOf = (tab: SidebarTab): ReactNode => {
    const meta = tab.meta as { dir?: boolean } | undefined
    if (tab.type === 'editor' && tab.path !== undefined && meta?.dir !== true)
      return service.fileIcon(tab.path, 14)
    const descriptor = service.getTab(tab.type)
    if (descriptor === undefined)
      return null
    if (typeof descriptor.icon === 'function')
      return descriptor.icon(14)
    return descriptor.icon
  }

  const tabBadgeOf = (tab: SidebarTab): ReactNode => {
    const descriptor = service.getTab(tab.type)
    if (descriptor?.badge === undefined)
      return null
    let value: string | number | null | undefined
    try {
      value = descriptor.badge(ctx, shellScope, state)
    }
    catch (error) {
      console.error('[dsh-better-sidebar] tab badge error:', error)
      return null
    }
    if (value === null || value === undefined || value === '')
      return null
    const text = typeof value === 'number' && value > 99
? '99+'
: String(value)
    return <span className={css.tabBadge}>{text}</span>
  }

  const tabRightActionsOf = (tab: SidebarTab, paneId: string): ReactNode => {
    const descriptor = service.getTab(tab.type)
    if (descriptor?.rightActions === undefined)
      return null
    try {
      return descriptor.rightActions(ctx, shellScope, state, tab, paneId)
    }
    catch (error) {
      console.error('[dsh-better-sidebar] tab rightActions error:', error)
      return null
    }
  }

  const renderTab = (tab: SidebarTab, active: boolean, paneId: string): ReactNode => (
    <TabContent
      tab={tab}
      paneId={paneId}
      sessionId={activeSessionId}
      cwd={cwd}
      expanded={state.expanded}
      revealed={state.revealed ?? []}
      onToggleDir={(path) => {
        store.reduce(s => toggleExpanded(s, path))
      }}
      onReferenceFile={shell.referenceInChat}
      onAddToConversation={shell.addToConversation}
      ctx={ctx}
      store={store}
      visible={panelVisible && active}
      onSubagentJump={shell.jumpToChild}
      onOpenDiff={(diffTab) => {
        store.reduce(s => openDiffTab(s, paneId, diffTab))
      }}
      localeRevision={shell.localeRevision}
      tabsVersion={shell.tabsVersion}
    />
  )

  return (
    <div
      className={css.shell}
      data-better-sidebar-desktop="tab"
      data-desktop-tab="files"
      data-visible={panelVisible ? 'true' : 'false'}
    >
      <div className={css.shellBody}>
        <RenderBoundary className={css.boundaryError}>
          <Workbench
            state={state}
            tree={state.bottomSplits}
            newTabOptions={newTabOptions}
            actions={actionsMemo}
            onNewTab={onNewTab}
            renderTab={renderTab}
            getTabIcon={tabIconOf}
            getTabBadge={tabBadgeOf}
            isTabUnread={tab => isUnread(state, tab.type)}
            getTabRightActions={tabRightActionsOf}
            onRevealInFileManager={shell.revealTabFile}
          />
        </RenderBoundary>
      </div>
    </div>
  )
}

export function DesktopSettings({ store, service, locale }: {
  store: SidebarStore
  service: DesktopBackend['service']
  locale: DsBotLocaleLike
}): ReactNode {
  const localeRevision = useLocaleRevision(locale)
  void localeRevision
  return (
    <div className={css.settings} data-better-sidebar-desktop="settings">
      <RenderBoundary className={css.boundaryError}>
        <SideCardSection store={store} service={service} />
      </RenderBoundary>
    </div>
  )
}

export function DesktopWindows({ service }: { service: DesktopBackend['service'] }): ReactNode {
  return <WindowHost host={service.windowHost} formats={service.clues} />
}
