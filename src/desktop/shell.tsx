import type { ReactNode } from 'react'
import type { DropZone, SidebarStore, SidebarTab } from '../client/shell/state.ts'
import type { TabDragPayload } from '../client/shell/tab-bar.tsx'
import type { WorkbenchActions } from '../client/shell/workbench.tsx'
import type { Context } from '../shared/context-types.ts'
import type { DsBotLocaleLike } from './adapter.ts'
import type { DesktopBackend } from './backend.ts'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { confirmDiscardDraft } from '../client/editor/editor-dirty.ts'
import { createOpenInApp } from '../client/explorer/open-in-app.ts'
import { isZh, localeSignature, t } from '../client/locales/index.ts'
import { RenderBoundary } from '../client/shell/render-boundary.tsx'
import { useSessionScope } from '../client/shell/session-scope.ts'
import { SideCardSection } from '../client/shell/side-card-section.tsx'
import { isUnread, leafWithTab, moveTab, moveTabToEdge, openDiffTab, resizeSplitIn, toggleExpanded } from '../client/shell/state.ts'
import { buildNewTabOptions, TabContent } from '../client/shell/tab-content.tsx'
import { useSessionRoot } from '../client/shell/use-session-root.ts'
import { Workbench } from '../client/shell/workbench.tsx'
import { appendPathToConversation } from '../client/sidechat/path-in-chat.ts'
import { referenceInChat as referenceInChatShared } from '../client/sidechat/reference-in-chat.ts'
import { WindowHost } from '../client/windows/index.ts'
import css from './desktop.module.css'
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

export interface DesktopPanelProps {
  ctx: Context
  store: SidebarStore
  service: DesktopBackend['service']
  locale: DsBotLocaleLike
  sessionId?: string | undefined
  visible?: boolean
  actions?: unknown
}

/**
 * The desktop workbench rendered inside DS Bot's right-panel plugin tab.
 * One self-contained panel hosts the plugin's own tab strip (files/editor,
 * changes, tasks, side chat, clues, terminal) for the active DS Bot session,
 * reusing the same store, service, registry and tab bodies as DSH Web.
 */
export function DesktopPanel(props: DesktopPanelProps): ReactNode {
  const { ctx, store, service, locale, sessionId, visible = true, actions } = props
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
  const cwd = useSessionRoot(ctx, activeSessionId, { visible: panelVisible && activeSessionId !== undefined })
  const shellScope = useSessionScope(activeSessionId, cwd)
  const newTabOptions = useMemo(() => {
    if (state === undefined || shellScope === undefined)
      return []
    return buildNewTabOptions(state, ctx, shellScope)
  }, [state, ctx, shellScope])

  const customCss = snapshot.prefs.customCss
  useEffect(() => {
    const tags: HTMLStyleElement[] = []
    if (customCss !== '')
      tags.push(injectUserCss('data-dsh-custom-css', 'custom', customCss))
    return () => {
      for (const tag of tags) tag.remove()
    }
  }, [customCss])

  const actionsMemo: WorkbenchActions = useMemo(() => ({
    closeTab: (_paneId, tabId) => {
      if (!confirmDiscardDraft(tabId, t('closeUnsavedConfirm'), activeSessionId))
        return
      ctx.get('betterSidebar')?.closeTab(tabId, shellScope)
    },
    activateTab: (_paneId, tabId) => {
      ctx.get('betterSidebar')?.activateTab(tabId, shellScope)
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
    activeSessionId,
    ctx,
    shellScope,
  ])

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
    const hostActions = actions as {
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
  }, [actions])

  if (sessionId === undefined || sessionId === '') {
    const emptyText = isZh()
      ? '请选择一个会话后使用侧边卡片'
      : 'Select a conversation to use Side card'
    return (
      <div className={css.shell} data-better-sidebar-desktop="empty">
        <div className={css.empty}>{emptyText}</div>
      </div>
    )
  }
  if (state === undefined || activeSessionId === undefined || shellScope === undefined)
    return <div className={css.shell} data-better-sidebar-desktop="loading" />

  const onNewTab = (optionId: string): void => {
    const descriptor = service.getTab(optionId)
    if (descriptor === undefined)
      return
    let title: string
    if (typeof descriptor.title === 'function')
      title = descriptor.title()
    else
      title = descriptor.title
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
    let text: string
    if (typeof value === 'number') {
      text = value > 99
        ? '99+'
        : String(value)
    }
    else {
      text = String(value)
    }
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

  const isTabUnread = (tab: SidebarTab): boolean => isUnread(state, tab.type)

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
      onReferenceFile={referenceInChat}
      onAddToConversation={addToConversation}
      ctx={ctx}
      store={store}
      visible={panelVisible && active}
      onSubagentJump={jumpToChild}
      onOpenDiff={(diffTab) => {
        store.reduce(s => openDiffTab(s, paneId, diffTab))
      }}
      localeRevision={localeRevision}
      tabsVersion={tabsVersion}
    />
  )

  return (
    <div className={css.shell} data-better-sidebar-desktop="panel" data-visible={panelVisible ? 'true' : 'false'}>
      <RenderBoundary className={css.boundaryError}>
        <div className={css.shellBody}>
          <Workbench
            state={state}
            tree={state.bottomSplits}
            newTabOptions={newTabOptions}
            actions={actionsMemo}
            onNewTab={onNewTab}
            renderTab={renderTab}
            getTabIcon={tabIconOf}
            getTabBadge={tabBadgeOf}
            isTabUnread={isTabUnread}
            getTabRightActions={tabRightActionsOf}
            onRevealInFileManager={revealTabFile}
          />
        </div>
      </RenderBoundary>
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
