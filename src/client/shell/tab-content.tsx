import type { Context } from '../../shared/context-types.ts'
import type { SessionScope } from './api.ts'
import type { SidebarState, SidebarStore, SidebarTab } from './state.ts'
import type { NewTabOption } from './tab-bar.tsx'
import type { TabContentMemoKey } from './tab-content-memo.ts'
/**
 * The tab-content cell + the + menu builder, extracted from sidebar.tsx
 * (behavior identical): one memoized cell dispatches a tab to its registry
 * descriptor's component, and buildNewTabOptions derives the + menu rows
 * from the same registry.
 */
import { createElement, memo } from 'react'
import { OrphanedTab } from './orphaned-tab.tsx'
import { RenderBoundary } from './render-boundary.tsx'
import { useSessionScope } from './session-scope.ts'
import css from './shell.module.css'
import { tabContentCompare } from './tab-content-memo.ts'

/**
 * Props of one tab's content cell = the memo key (tab-content-memo.ts) plus
 *  the runtime objects/callbacks the cell renders with. The memo comparator
 *  is the pure `tabContentCompare`; anything in the key decides a re-render
 *  must propagate, anything outside it must be a stable object (ctx/store)
 *  or covered by a compared field (paneId covers onOpenDiff's captured
 *  pane; sessionId/cwd cover onReferenceFile).
 */
interface TabContentProps extends TabContentMemoKey {
  onToggleDir: (path: string) => void
  onReferenceFile: (path: string, isDir: boolean) => void
  /**
   * Append a row's absolute path to the composer draft (forwarded to the tab
   *  component; absent → the tree hides the "add to conversation" row).
   */
  onAddToConversation?: (path: string, isDir: boolean) => void
  ctx: Context
  store: SidebarStore
  /** Fired before a topology node jumps to its child session (see Sidebar). */
  onSubagentJump: (childSessionId: string) => void
  /** Open a diff tab from the git panel (placement handled by the store). */
  onOpenDiff: (tab: SidebarTab) => void
}

/** Render the content of one tab (dispatched by type). */
export const TabContent = memo((props: TabContentProps) => {
  const { tab, sessionId, cwd, expanded, revealed, onToggleDir, onReferenceFile, onAddToConversation, ctx, store, visible, onSubagentJump, onOpenDiff } = props
  // Stable by content (see session-scope.ts): a tab body keys its memos and
  // effects off this object, so rebuilding it per render made every such
  // dependency look changed whenever a COMPARED field moved — a directory
  // toggle (`expanded`), a reveal, a locale switch. The diff preview then
  // re-ran its whole-document rewrite and its content tab re-issued a
  // whole-file `fs.read`, flashing its loading row.
  const scope = useSessionScope(sessionId, cwd)
  const descriptor = ctx.get('betterSidebar')?.getTab(tab.type)
  if (descriptor === undefined) {
    return <OrphanedTab ctx={ctx} store={store} scope={scope} tab={tab} visible={visible} />
  }
  return createElement(
    RenderBoundary,
    { className: css.tabBoundaryError },
    createElement(descriptor.component, {
      ctx,
      store,
      scope,
      tab,
      visible,
      expanded,
      revealed,
      onToggleDir,
      onReferenceFile,
      onAddToConversation,
      onOpenDiff,
      onSubagentJump,
    }),
  )
}, tabContentCompare)

/**
 * The + menu options for the current state, driven by the tab registry.
 * Hidden tabs (editor/diff) never show; `available` returning false shows
 * a disabled row instead of hiding the option.
 * Tabs the user disabled in the side card settings are filtered out
 * entirely — re-enabling them is the settings page's job.
 */
export function buildNewTabOptions(state: SidebarState, ctx: Context, scope: SessionScope): NewTabOption[] {
  const service = ctx.get('betterSidebar')
  if (service === undefined)
    return []
  return service.getTabs()
    .filter(d => !d.hidden && service.isTabEnabled(d.id))
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
    .map(d => ({
      id: d.id,
      label: typeof d.title === 'function'
        ? d.title()
        : d.title,
      disabled: !(d.available?.(ctx, scope, state) ?? true),
      // 14 matches the compact + menu's icon slot (compactList .itemIcon).
      icon: typeof d.icon === 'function'
        ? d.icon(14)
        : d.icon,
    }))
}
