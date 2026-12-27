import type { ReactNode } from 'react'
import type { SidebarStore, SidebarTab } from '../client/shell/state.ts'
import type { Context } from '../shared/context-types.ts'
import type { DsBotLocaleLike } from './adapter.ts'
import type { DesktopBackend } from './backend.ts'
import type { DesktopTabKind } from './native-tabs.ts'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { DiffTab } from '../client/changes/diff-tab.tsx'
import { createOpenInApp } from '../client/explorer/open-in-app.ts'
import { isZh, localeSignature, t } from '../client/locales/index.ts'
import { RenderBoundary } from '../client/shell/render-boundary.tsx'
import { useSessionScope } from '../client/shell/session-scope.ts'
import { SideCardSection } from '../client/shell/side-card-section.tsx'
import { allLeaves, toggleExpanded } from '../client/shell/state.ts'
import { TabContent } from '../client/shell/tab-content.tsx'
import { useSessionRoot } from '../client/shell/use-session-root.ts'
import { appendPathToConversation } from '../client/sidechat/path-in-chat.ts'
import { referenceInChat as referenceInChatShared } from '../client/sidechat/reference-in-chat.ts'
import { WindowHost } from '../client/windows/index.ts'
import css from './desktop.module.css'
import { DESKTOP_TAB_BY_KIND } from './native-tabs.ts'
import './native.css'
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
  const { ctx, store, service, kind } = props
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
    const scope = shell.shellScope
    if (scope === undefined || diffTab.diff === undefined)
      return
    const diff = diffTab.diff
    const title = diff.kind === 'worktree'
      ? diff.path
      : `${diff.hash} ${diff.subject}`.trim()
    service.windows.open({
      id: `desktop-diff:${scope.sessionId}:${title}`,
      sessionId: scope.sessionId,
      title: title || t('changes'),
      content: <DiffTab scope={scope} diff={diff} />,
      size: 'document',
    })
  }, [service, shell.shellScope])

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
 * The Files page as a DS Bot native tab: one in-place file window.
 * The path-less editor tab renders the full-width workspace tree; opening a
 * file switches that same window's path (through the desktop backend), and a
 * header action returns to the tree. DS Bot's native tab strip is the only
 * outer tab chrome; there is no nested plugin workbench tab bar.
 */
export function DesktopFilesTab(props: DesktopTabProps): ReactNode {
  const { ctx, store, service } = props
  const shell = useDesktopSession(props)

  const editorTab = useMemo<SidebarTab | undefined>(() => {
    if (shell.state === undefined)
      return undefined
    return allLeaves(shell.state.bottomSplits)
      .flatMap(leaf => leaf.tabs)
      .find(tab => tab.type === 'editor')
  }, [shell.state])

  useEffect(() => {
    if (!shell.panelVisible || !shell.sessionReady || shell.state === undefined || shell.shellScope === undefined || editorTab !== undefined)
      return
    if (!service.isTabEnabled('editor'))
      return
    const descriptor = service.getTab('editor')
    const title = descriptor === undefined
      ? t('files')
      : (typeof descriptor.title === 'function'
          ? descriptor.title()
          : descriptor.title)
    service.openTab({
type: 'editor',
title,
target: 'bottom',
meta: { treeOpen: false },
}, shell.shellScope)
  }, [
    shell.panelVisible,
    shell.sessionReady,
    shell.state,
    shell.shellScope,
    editorTab,
    service,
  ])

  if (!shell.hasSession) {
    return (
      <div className={css.shell} data-better-sidebar-desktop="empty" data-desktop-tab="files">
        <div className={css.empty}>{emptyMessage()}</div>
      </div>
    )
  }
  if (!shell.sessionReady || shell.state === undefined || shell.activeSessionId === undefined || shell.shellScope === undefined || shell.cwd === undefined || editorTab === undefined)
    return <div className={css.shell} data-better-sidebar-desktop="loading" data-desktop-tab="files" />

  return (
    <div
      className={css.shell}
      data-better-sidebar-desktop="tab"
      data-desktop-tab="files"
      data-visible={shell.panelVisible ? 'true' : 'false'}
    >
      <div className={css.shellBody}>
        <RenderBoundary className={css.boundaryError}>
          <TabContent
            tab={editorTab}
            paneId="desktop-files"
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
            onOpenDiff={() => {
              // The editor tab does not expand diffs; its handler is unused.
            }}
            localeRevision={shell.localeRevision}
            tabsVersion={shell.tabsVersion}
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
