/**
 * The plugin pages DS Bot exposes as native right-panel tabs.
 *
 * DS Bot's own right panel already owns Side Chat and the terminal, so this
 * plugin contributes only its own pages (files/editor, changes, tasks, clues)
 * directly on `sidebar.right.pane.tab` instead of wrapping them in one
 * umbrella tab with a second tab strip. Each entry maps a DS Bot slot id to
 * the plugin tab type it renders and its localized label key.
 */
export type DesktopTabKind = 'files' | 'changes' | 'tasks' | 'clues'
export type DesktopTabLabelKey = 'files' | 'changes' | 'clueTabTitle' | 'subagent'

export interface DesktopTabDefinition {
  /** Slot id inside the plugin; DS Bot exposes it as `plugin:<id>`. */
  id: string
  kind: DesktopTabKind
  /** Plugin tab descriptor type rendered by this native tab. */
  type: 'editor' | 'git' | 'subagent' | 'clues'
  labelKey: DesktopTabLabelKey
  order: number
}

export const DESKTOP_TABS: readonly DesktopTabDefinition[] = [
  {
id: 'better-sidebar-files',
kind: 'files',
type: 'editor',
labelKey: 'files',
order: 60,
},
  {
id: 'better-sidebar-changes',
kind: 'changes',
type: 'git',
labelKey: 'changes',
order: 61,
},
  {
id: 'better-sidebar-clues',
kind: 'clues',
type: 'clues',
labelKey: 'clueTabTitle',
order: 62,
},
  {
id: 'better-sidebar-tasks',
kind: 'tasks',
type: 'subagent',
labelKey: 'subagent',
order: 63,
},
]

export const DESKTOP_TAB_BY_KIND = Object.fromEntries(
  DESKTOP_TABS.map(definition => [definition.kind, definition]),
) as Record<DesktopTabKind, DesktopTabDefinition>

/** The DS Bot native tab id for one plugin page, as `actions.setRightPanelTab` expects. */
export function dsBotTabId(kind: DesktopTabKind): string {
  return `plugin:${DESKTOP_TAB_BY_KIND[kind].id}`
}

/** Plugin tab types that open a DS Bot native page instead of a nested workbench tab. */
export const NATIVE_TAB_KIND_BY_TYPE: Readonly<Record<string, DesktopTabKind>> = {
  git: 'changes',
  subagent: 'tasks',
  clues: 'clues',
}
