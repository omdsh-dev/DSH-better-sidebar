import type { Context } from '../../shared/context-types.ts'
import type { TimelineProgressPrecision, TimelineSettings, TimelineView } from './model.ts'
/**
 * Client projection & settings observers for the official `@deepseek-ai/dsh-timeline`
 * plugin, plus a visibility-gated minute clock (`setTimeout`, never `setInterval`).
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  DEFAULT_TIMELINE_SETTINGS,
  MINUTE_MS,
  minuteAt,
  parseTimelineView,

} from './model.ts'

export const OFFICIAL_TIMELINE_PLUGIN_ID = '@deepseek-ai/dsh-timeline'
export const TIMELINE_PROJECTION = 'timeline'
export const TIMELINE_CONFIG_ID = 'timeline-experimental'

interface OfficialTabRegistry {
  get: (kind: string) => { readonly id: string } | undefined
}

interface ProjectionFace {
  getSnapshot: () => unknown
  subscribe: (listener: () => void) => () => void
}

interface SessionsFace {
  binding?: (id: string) => {
    session: { projections: { faceOf: (key: string) => ProjectionFace | undefined } }
  } | undefined
}

interface ListProjections {
  projectionsBySession?: Readonly<Record<string, { values?: Readonly<Record<string, unknown>> }>>
}

interface ConfigFormHandle {
  getSnapshot: () => { status?: string, value?: unknown }
  subscribe: (listener: () => void) => () => void
}

interface ConfigFormsFace {
  get?: (id: string) => ConfigFormHandle | undefined
}

/** Whether the official `@deepseek-ai/dsh-timeline` plugin currently holds `timeline`. */
export function officialTimelineInstalled(ctx: Context): boolean {
  if (typeof ctx.get !== 'function')
    return false
  const tabs = ctx.get('sidebarRightTabs') as unknown as OfficialTabRegistry | undefined
  if (tabs === undefined || typeof tabs.get !== 'function')
    return false
  try {
    return tabs.get('timeline')?.id === OFFICIAL_TIMELINE_PLUGIN_ID
  }
  catch {
    return false
  }
}

export function timelineFaceOf(ctx: Context, sessionId: string): ProjectionFace | undefined {
  try {
    const sessions = ctx.sessions as unknown as SessionsFace
    return sessions.binding?.(sessionId)?.session.projections.faceOf(TIMELINE_PROJECTION)
  }
  catch {
    return undefined
  }
}

/**
 * Subscribe to one session's `timeline` projection.
 * Uses the host slot's `hostView` when passed by `useProjection('timeline')`,
 * falling back to `sessions.binding(sessionId)` and `sessions.list` published values.
 */
export function useTimelineView(
  ctx: Context,
  sessionId: string,
  hostView?: unknown,
): { view: TimelineView | null, available: boolean } {
  const list = ctx.sessions.list
  const listSnapshot = useSyncExternalStore(
    useCallback((listener: () => void) => list.subscribe(listener), [list]),
    useCallback(() => list.getSnapshot(), [list]),
  )
  const face = useMemo(
    () => (hostView !== undefined
      ? undefined
      : timelineFaceOf(ctx, sessionId)),
    [ctx, sessionId, hostView, listSnapshot],
  )
  const subscribe = useCallback(
    (listener: () => void) => (face === undefined
      ? () => {}
      : face.subscribe(listener)),
    [face],
  )
  const getSnapshot = useCallback(() => (face === undefined
    ? undefined
    : face.getSnapshot()), [face])
  const live = useSyncExternalStore(subscribe, getSnapshot)
  const published = (listSnapshot as unknown as ListProjections).projectionsBySession?.[sessionId]?.values?.timeline
  const raw = hostView ?? live ?? published
  const view = useMemo(() => parseTimelineView(raw), [raw])
  return { view, available: raw !== undefined || officialTimelineInstalled(ctx) }
}

const EMPTY_FORM_SNAPSHOT: { status?: string, value?: unknown } = {}

const NO_FORM: ConfigFormHandle = {
  getSnapshot: () => EMPTY_FORM_SNAPSHOT,
  subscribe: () => () => {},
}

function parseTimelineSettings(raw: unknown): TimelineSettings {
  if (typeof raw !== 'object' || raw === null)
    return DEFAULT_TIMELINE_SETTINGS
  const record = raw as Record<string, unknown>
  const decimals = record.progressDecimals
  const progressDecimals: TimelineProgressPrecision
    = decimals === 0 || decimals === 1 || decimals === 2 || decimals === 3
      ? decimals
      : 2
  const intervalMs = typeof record.intervalMs === 'number' && Number.isFinite(record.intervalMs) && record.intervalMs >= MINUTE_MS
    ? record.intervalMs
    : DEFAULT_TIMELINE_SETTINGS.intervalMs
  const rollupFactors = Array.isArray(record.rollupFactors)
    && record.rollupFactors.every((item): item is number => typeof item === 'number' && Number.isFinite(item) && item > 0)
    ? record.rollupFactors
    : DEFAULT_TIMELINE_SETTINGS.rollupFactors
  return {
    progressDecimals,
    segmentedProgress: typeof record.segmentedProgress === 'boolean'
      ? record.segmentedProgress
      : DEFAULT_TIMELINE_SETTINGS.segmentedProgress,
    reportsEnabled: typeof record.reportsEnabled === 'boolean'
      ? record.reportsEnabled
      : DEFAULT_TIMELINE_SETTINGS.reportsEnabled,
    intervalMs,
    rollupFactors,
  }
}

/** Read official `@deepseek-ai/dsh-timeline` settings (`timeline-experimental`) reactively. */
export function useTimelineSettings(ctx: Context): TimelineSettings {
  const form = useMemo(() => {
    try {
      const forms = ctx.get('configForms') as unknown as ConfigFormsFace | undefined
      return forms?.get?.(TIMELINE_CONFIG_ID) ?? NO_FORM
    }
    catch {
      return NO_FORM
    }
  }, [ctx])
  const snapshot = useSyncExternalStore(
    useCallback((listener: () => void) => form.subscribe(listener), [form]),
    useCallback(() => form.getSnapshot(), [form]),
  )
  return useMemo(() => parseTimelineSettings(snapshot.value), [snapshot.value])
}

/**
 * Visibility-gated minute clock (`setTimeout` aligned to minute boundary,
 * zero `setInterval` timers so steady-state timer ledger stays clean).
 */
export function useMinuteClock(active: boolean): number {
  const [minute, setMinute] = useState(() => minuteAt(Date.now()))
  useEffect(() => {
    if (!active)
      return undefined
    let timer: number | undefined
    const scheduleNext = (): void => {
      if (typeof document !== 'undefined' && document.hidden)
        return
      const now = Date.now()
      setMinute(minuteAt(now))
      const wait = Math.max(500, MINUTE_MS - (now % MINUTE_MS) + 25)
      timer = window.setTimeout(scheduleNext, wait)
    }
    const onVisibility = (): void => {
      if (timer !== undefined) {
        window.clearTimeout(timer)
        timer = undefined
      }
      if (!document.hidden)
        scheduleNext()
    }
    scheduleNext()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      if (timer !== undefined)
        window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [active])
  return minute
}
