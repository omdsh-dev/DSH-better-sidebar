/**
 * Slot-shadowing integration for the official `@deepseek-ai/dsh-timeline` tab.
 *
 * Registers an occupant on `sidebar.right.pane.tab` with:
 * - `key: '@deepseek-ai/dsh-timeline'` (matching the official tab type id)
 * - `priority: -1` (lower than the official plugin's default `0`, so `SlotCore`
 *   sorts ours first and shadows the official tab body without duplicating
 *   tabs, Start Page cards, or `TaskDock` controls)
 *
 * When the user disables `pluginSettings.timeline.takeover`, this registration
 * is immediately disposed so the official Timeline body resumes without a reload.
 */
import { useEffect, useState, type ReactNode } from 'react'
import type { Context } from '../../context-types.ts'
import { RenderBoundary } from '../RenderBoundary.tsx'
import { timelineTakeoverOf } from '../prefs.ts'
import type { SidebarStore } from '../state.ts'
import design from '../ui/design.module.css'
import sidebarCss from '../sidebar.module.css'
import { OFFICIAL_TIMELINE_PLUGIN_ID } from './projection.ts'
import { TimelinePanel } from './TimelinePanel.tsx'
import { createTimelineViewStore, type TimelineViewStore } from './view-store.ts'

export interface OfficialTimelineSlotProps {
  ctx: Context
  store: SidebarStore
  sessionId: string
  viewStore: TimelineViewStore
  useProjection?: (key: string) => unknown
  useSession?: <T>(selector: (session: { running?: boolean }) => T) => T
  useTabInfo?: () => {
    tab?: { visible?: boolean }
    sidebar?: { expanded?: boolean }
  } | undefined
}

export function OfficialTimelineCover({
  ctx,
  store,
  sessionId,
  viewStore,
  useProjection,
  useSession,
  useTabInfo,
}: OfficialTimelineSlotProps): ReactNode {
  const hostView = useProjection?.('timeline')
  const hostRunning = useSession?.(session => session.running === true)
  const tabInfo = useTabInfo?.()
  const active = tabInfo?.tab?.visible ?? true
  const dockOpen = (tabInfo?.sidebar?.expanded ?? true) && active

  return (
    <RenderBoundary className={sidebarCss.tabBoundaryError}>
      <div
        className={[design.surface, sidebarCss.nativeTabHost].join(' ')}
        data-dsh-native-tab-host=""
        data-better-timeline-cover=""
      >
        <TimelinePanel
          ctx={ctx}
          store={store}
          sessionId={sessionId}
          hostView={hostView}
          hostRunning={hostRunning}
          active={active}
          dockOpen={dockOpen}
          viewStore={viewStore}
        />
      </div>
    </RenderBoundary>
  )
}

function subscribeTakeover(store: SidebarStore, onChange: (enabled: boolean) => void): () => void {
  let current = timelineTakeoverOf(store.getSnapshot().prefs)
  return store.subscribe(() => {
    const next = timelineTakeoverOf(store.getSnapshot().prefs)
    if (next !== current) {
      current = next
      onChange(next)
    }
  })
}

/**
 * Conditionally cover the official `@deepseek-ai/dsh-timeline` tab body while
 * `timelineTakeoverOf(prefs)` is enabled.
 */
export function registerOfficialTimelineCover(ctx: Context, store: SidebarStore): () => void {
  const viewStore = createTimelineViewStore()
  let disposeSlot: (() => void) | undefined

  const mountSlot = (): void => {
    if (disposeSlot !== undefined) return
    try {
      disposeSlot = ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: OFFICIAL_TIMELINE_PLUGIN_ID,
        priority: -1,
        inject: (sessionId: string) => ({ ctx, store, sessionId, viewStore }),
      }, OfficialTimelineCover))
    } catch (error) {
      console.error('[dsh-better-sidebar] official timeline cover registration failed:', error)
      disposeSlot = undefined
    }
  }

  const unmountSlot = (): void => {
    const dispose = disposeSlot
    disposeSlot = undefined
    if (dispose === undefined) return
    try {
      dispose()
    } catch (error) {
      console.error('[dsh-better-sidebar] official timeline cover release failed:', error)
    }
  }

  const sync = (enabled: boolean): void => {
    if (enabled) mountSlot()
    else unmountSlot()
  }

  sync(timelineTakeoverOf(store.getSnapshot().prefs))
  const unsub = subscribeTakeover(store, sync)

  return () => {
    unsub()
    unmountSlot()
  }
}

/** Reactive hook used by settings UI to observe whether takeover is enabled. */
export function useTimelineTakeover(store: SidebarStore): boolean {
  const [enabled, setEnabled] = useState(() => timelineTakeoverOf(store.getSnapshot().prefs))
  useEffect(() => subscribeTakeover(store, setEnabled), [store])
  return enabled
}
