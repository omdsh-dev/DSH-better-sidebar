/**
 * Bounded per-session UI state for the Timeline tab.
 *
 * The official `timeline` tab does not declare `keepMounted: true`, so switching
 * tabs unmounts its body. Keeping view choices, fold state, and per-target
 * discussion drafts here preserves them across tab switches within the same
 * activation while bounding memory (`MAX_SESSIONS = 32`, FIFO eviction).
 */
import type { TimelineFoldLevel } from '../../shared/prefs-shared.ts'
import type { ChronicleFilter } from './chronicle-model.ts'
import type { TimelineAnnotationTarget } from './model.ts'

export type TimelineSection = 'tasks' | 'reports'

export type TimelineDetailTarget
  = | TimelineAnnotationTarget
    | { kind: 'tree', tree: string }

export interface AnnotationDraft {
  open: boolean
  text: string
  id: string | null
  busy: boolean
  messageKey: 'timelineAnnotationSaved' | 'timelineAnnotationNotifyFailed' | 'timelineAnnotationSaveFailed' | null
}

export const EMPTY_DRAFT: AnnotationDraft = {
  open: false,
  text: '',
  id: null,
  busy: false,
  messageKey: null,
}

export interface TimelineSessionViewState {
  selectedTreeId: string | null
  section: TimelineSection
  foldLevelOverride?: TimelineFoldLevel
  collapsedTaskIds: ReadonlySet<string>
  toggledStageIds: ReadonlySet<string>
  expandedFoldGroups: ReadonlySet<string>
  foldedTaskIds: ReadonlySet<string>
  chronicleFilter: ChronicleFilter
  reportLevelFilter: 'all' | number
  showNoActivity: boolean
  discussionsOpen: boolean
  drafts: Readonly<Record<string, AnnotationDraft>>
}

const MAX_SESSIONS = 32
const MAX_DRAFTS_PER_SESSION = 32

function defaultSessionState(): TimelineSessionViewState {
  return {
    selectedTreeId: null,
    section: 'tasks',
    collapsedTaskIds: new Set(),
    toggledStageIds: new Set(),
    expandedFoldGroups: new Set(),
    foldedTaskIds: new Set(),
    chronicleFilter: 'all',
    reportLevelFilter: 'all',
    showNoActivity: false,
    discussionsOpen: false,
    drafts: {},
  }
}

const DEFAULT_SESSION_STATE: TimelineSessionViewState = defaultSessionState()

export function targetDraftKey(target: TimelineDetailTarget): string {
  if (target.kind === 'tree')
    return `tree:${target.tree}`
  if (target.kind === 'task')
    return `task:${target.tree}:${target.task}`
  return `report:${target.report}`
}

export interface TimelineViewStore {
  get: (sessionId: string) => TimelineSessionViewState
  update: (sessionId: string, patch: Partial<TimelineSessionViewState>) => void
  updateDraft: (sessionId: string, key: string, patch: Partial<AnnotationDraft>) => void
  resetDraft: (sessionId: string, key: string) => void
  subscribe: (listener: () => void) => () => void
  forgetTree: (sessionId: string, treeId: string) => void
}

export function createTimelineViewStore(): TimelineViewStore {
  const states = new Map<string, TimelineSessionViewState>()
  const listeners = new Set<() => void>()

  const notify = (): void => {
    for (const listener of listeners) listener()
  }

  const ensure = (sessionId: string): TimelineSessionViewState => {
    let entry = states.get(sessionId)
    if (entry === undefined) {
      if (states.size >= MAX_SESSIONS) {
        const oldest = states.keys().next()
        if (oldest.done !== true)
          states.delete(oldest.value)
      }
      entry = defaultSessionState()
      states.set(sessionId, entry)
    }
    return entry
  }

  return {
    get: sessionId => states.get(sessionId) ?? DEFAULT_SESSION_STATE,
    update: (sessionId, patch) => {
      const current = ensure(sessionId)
      states.set(sessionId, {
        ...current,
        ...patch,
      })
      notify()
    },
    updateDraft: (sessionId, key, patch) => {
      const current = ensure(sessionId)
      const prev = current.drafts[key] ?? EMPTY_DRAFT
      const nextDrafts: Record<string, AnnotationDraft> = {
        ...current.drafts,
        [key]: {
          ...prev,
          ...patch,
        },
      }
      const keys = Object.keys(nextDrafts)
      if (keys.length > MAX_DRAFTS_PER_SESSION) {
        delete nextDrafts[keys[0]!]
      }
      states.set(sessionId, { ...current, drafts: nextDrafts })
      notify()
    },
    resetDraft: (sessionId, key) => {
      const current = ensure(sessionId)
      if (!(key in current.drafts))
        return
      const nextDrafts = { ...current.drafts }
      delete nextDrafts[key]
      states.set(sessionId, { ...current, drafts: nextDrafts })
      notify()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    forgetTree: (sessionId, treeId) => {
      const current = states.get(sessionId)
      if (current === undefined)
        return
      states.set(sessionId, {
        ...current,
        selectedTreeId: current.selectedTreeId === treeId
          ? null
          : current.selectedTreeId,
      })
      notify()
    },
  }
}

/** Shared per-activation fallback store when callers do not inject one. */
export const sharedTimelineViewStore = createTimelineViewStore()
