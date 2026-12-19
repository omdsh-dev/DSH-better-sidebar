/**
 * Timeline data model, projection parser, weighted progress calculation,
 * priority inheritance, control-request reconciliation, and duration helpers.
 *
 * All algorithms mirror `@deepseek-ai/dsh-timeline` (`records.ts`, `tasks.ts`,
 * `controls.ts`, `periods.ts`, `policy.ts`, `checkpoint.ts`) so every metric,
 * percentage cap (`0.9999`), control status, and checkpoint validation agrees
 * byte-for-byte with the host plugin without importing it.
 */

export type TimelineStatus = 'pending' | 'active' | 'paused' | 'blocked' | 'done' | 'retired'
export type TimelinePriority = 'P0' | 'P1' | 'P2' | 'P3'
export const TIMELINE_PRIORITIES: readonly TimelinePriority[] = ['P0', 'P1', 'P2', 'P3']
export type TimelineMode = 'serial' | 'parallel'

export const PROGRESS_STATES = ['done', 'active', 'pending', 'blocked'] as const
export type TimelineProgressState = (typeof PROGRESS_STATES)[number]

export type TimelineProgressParts = Record<
  TimelineProgressState,
  { fraction: number, leaves: number, titles: string[] }
>

export interface TimelineMeasure {
  progress: number
  remaining: number | null
  status: TimelineStatus
  parts?: TimelineProgressParts
}

export interface TimelineTaskRevision {
  parent: string | null
  title: string
  description: string
  status: TimelineStatus
  progress: number
  previousProgress: number | null
  done: readonly [number, number]
  weight: number
  note: string
  details: string
  priority: TimelinePriority | null
  at: number
}

export interface TimelineTask {
  id: string
  parent: string | null
  title: string
  description: string
  status: TimelineStatus
  done: readonly [number, number]
  timeShare: number
  remaining: number | null
  mode: TimelineMode
  note: string
  details: string
  priority: TimelinePriority | null
  createdAt: number
  updatedAt: number
  history: readonly TimelineTaskRevision[]
}

export interface TimelineTree {
  id: string
  title: string
  description: string
  tasks: readonly TimelineTask[]
  createdAt: number
  lastTaskUpdate?: number
}

export interface TimelineControlOutcome {
  status: 'applied' | 'completed' | 'unavailable' | 'answered' | 'superseded'
  at: number
}

export interface TimelineControl {
  action: 'pause' | 'resume'
  delivery: 'sending' | 'accepted' | 'unknown'
  outcome: TimelineControlOutcome | null
}

export type TimelineAnnotationTarget
  = | { kind: 'tree', tree: string }
    | { kind: 'task', tree: string, task: string }
    | { kind: 'report', report: string }

export type TimelineControlTarget = Exclude<TimelineAnnotationTarget, { kind: 'report' }>

export interface TimelineAnnotation {
  id: string
  target: TimelineAnnotationTarget
  text: string
  createdAt: number
  reply: { text: string, createdAt: number } | null
  control?: TimelineControl
}

export interface TimelineReportSummary {
  progress: readonly string[]
  uncertainties: readonly string[]
  userActions: readonly string[]
}

export interface TimelineReport {
  id: string
  level: number
  start: number
  end: number
  createdAt?: number
  policy: string
  children: readonly string[]
  source: 'model' | 'no-activity'
  toolCount: number
  covered: number
  contextSeq: number
  workMs?: number
  ranges?: readonly (readonly [number, number])[]
  summary: TimelineReportSummary
}

export interface TimelineView {
  trees: readonly TimelineTree[]
  annotations: readonly TimelineAnnotation[]
  activeTreeId: string | null
  reports: readonly TimelineReport[]
  error: string | null
}

export type TimelineProgressPrecision = 0 | 1 | 2 | 3

export interface TimelineSettings {
  progressDecimals: TimelineProgressPrecision
  segmentedProgress: boolean
  reportsEnabled: boolean
  intervalMs: number
  rollupFactors: readonly number[]
}

export const MINUTE_MS = 60_000
export const CONTROL_WAIT_MS = 2 * MINUTE_MS
export const CHECKPOINT_BYTES = 2 * 1024 * 1024

export const DEFAULT_TIMELINE_SETTINGS: TimelineSettings = {
  progressDecimals: 2,
  segmentedProgress: true,
  reportsEnabled: true,
  intervalMs: 15 * MINUTE_MS,
  rollupFactors: [4, 4],
}

const VALID_STATUSES = new Set<string>([
  'pending',
  'active',
  'paused',
  'blocked',
  'done',
  'retired',
])
const VALID_PRIORITIES = new Set<string>(['P0', 'P1', 'P2', 'P3'])
const VALID_OUTCOMES = new Set<string>([
  'applied',
  'completed',
  'unavailable',
  'answered',
  'superseded',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asStatus(value: unknown): TimelineStatus {
  return typeof value === 'string' && VALID_STATUSES.has(value)
    ? (value as TimelineStatus)
    : 'pending'
}

function asPriority(value: unknown): TimelinePriority | null {
  return typeof value === 'string' && VALID_PRIORITIES.has(value)
    ? (value as TimelinePriority)
    : null
}

function asDone(value: unknown): readonly [number, number] {
  if (Array.isArray(value) && value.length === 2
    && typeof value[0] === 'number' && Number.isFinite(value[0]) && value[0] >= 0
    && typeof value[1] === 'number' && Number.isFinite(value[1]) && value[1] > 0) {
    return [value[0], value[1]]
  }
  return [0, 1]
}

function asRevision(raw: unknown): TimelineTaskRevision | null {
  if (!isRecord(raw))
    return null
  if (typeof raw.at !== 'number' || !Number.isFinite(raw.at))
    return null
  return {
    parent: typeof raw.parent === 'string'
      ? raw.parent
      : null,
    title: typeof raw.title === 'string'
      ? raw.title
      : '',
    description: typeof raw.description === 'string'
      ? raw.description
      : '',
    status: asStatus(raw.status),
    progress: typeof raw.progress === 'number' && Number.isFinite(raw.progress)
      ? raw.progress
      : 0,
    previousProgress: typeof raw.previousProgress === 'number' && Number.isFinite(raw.previousProgress)
      ? raw.previousProgress
      : null,
    done: asDone(raw.done),
    weight: typeof raw.weight === 'number' && Number.isFinite(raw.weight) && raw.weight > 0
      ? raw.weight
      : 1,
    note: typeof raw.note === 'string'
      ? raw.note
      : '',
    details: typeof raw.details === 'string'
      ? raw.details
      : '',
    priority: asPriority(raw.priority),
    at: raw.at,
  }
}

function asTask(raw: unknown): TimelineTask | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.title !== 'string')
    return null
  const history = Array.isArray(raw.history)
    ? raw.history.map(asRevision).filter((item): item is TimelineTaskRevision => item !== null)
    : []
  return {
    id: raw.id,
    parent: typeof raw.parent === 'string'
      ? raw.parent
      : null,
    title: raw.title,
    description: typeof raw.description === 'string'
      ? raw.description
      : '',
    status: asStatus(raw.status),
    done: asDone(raw.done),
    timeShare: typeof raw.timeShare === 'number' && Number.isFinite(raw.timeShare) && raw.timeShare > 0
      ? raw.timeShare
      : 1,
    remaining: typeof raw.remaining === 'number' && Number.isFinite(raw.remaining) && raw.remaining >= 0
      ? raw.remaining
      : null,
    mode: raw.mode === 'parallel'
      ? 'parallel'
      : 'serial',
    note: typeof raw.note === 'string'
      ? raw.note
      : '',
    details: typeof raw.details === 'string'
      ? raw.details
      : '',
    priority: asPriority(raw.priority),
    createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
      ? raw.createdAt
      : 0,
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
      ? raw.updatedAt
      : 0,
    history,
  }
}

function asTree(raw: unknown): TimelineTree | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.title !== 'string')
    return null
  const tasks = Array.isArray(raw.tasks)
    ? raw.tasks.map(asTask).filter((item): item is TimelineTask => item !== null)
    : []
  return {
    id: raw.id,
    title: raw.title,
    description: typeof raw.description === 'string'
      ? raw.description
      : '',
    tasks,
    createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
      ? raw.createdAt
      : 0,
    ...(typeof raw.lastTaskUpdate === 'number' && Number.isFinite(raw.lastTaskUpdate)
      ? { lastTaskUpdate: raw.lastTaskUpdate }
      : {}),
  }
}

function asTarget(raw: unknown): TimelineAnnotationTarget | null {
  if (!isRecord(raw) || typeof raw.kind !== 'string')
    return null
  if (raw.kind === 'tree' && typeof raw.tree === 'string')
    return { kind: 'tree', tree: raw.tree }
  if (raw.kind === 'task' && typeof raw.tree === 'string' && typeof raw.task === 'string') {
    return { kind: 'task', tree: raw.tree, task: raw.task }
  }
  if (raw.kind === 'report' && typeof raw.report === 'string')
    return { kind: 'report', report: raw.report }
  return null
}

function asControl(raw: unknown): TimelineControl | undefined {
  if (!isRecord(raw))
    return undefined
  if (raw.action !== 'pause' && raw.action !== 'resume')
    return undefined
  const delivery = raw.delivery === 'accepted' || raw.delivery === 'unknown'
    ? raw.delivery
    : 'sending'
  let outcome: TimelineControlOutcome | null = null
  if (isRecord(raw.outcome) && typeof raw.outcome.status === 'string' && VALID_OUTCOMES.has(raw.outcome.status)) {
    outcome = {
      status: raw.outcome.status as TimelineControlOutcome['status'],
      at: typeof raw.outcome.at === 'number' && Number.isFinite(raw.outcome.at)
        ? raw.outcome.at
        : 0,
    }
  }
  return { action: raw.action, delivery, outcome }
}

function asAnnotation(raw: unknown): TimelineAnnotation | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.text !== 'string')
    return null
  const target = asTarget(raw.target)
  if (target === null)
    return null
  const reply = isRecord(raw.reply) && typeof raw.reply.text === 'string'
    ? {
        text: raw.reply.text,
        createdAt: typeof raw.reply.createdAt === 'number' && Number.isFinite(raw.reply.createdAt)
          ? raw.reply.createdAt
          : 0,
      }
    : null
  const control = asControl(raw.control)
  return {
    id: raw.id,
    target,
    text: raw.text,
    createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
      ? raw.createdAt
      : 0,
    reply,
    ...(control === undefined
      ? {}
      : { control }),
  }
}

function stringList(raw: unknown): string[] {
  if (!Array.isArray(raw))
    return []
  return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
}

function asReport(raw: unknown): TimelineReport | null {
  if (!isRecord(raw) || typeof raw.id !== 'string')
    return null
  if (typeof raw.level !== 'number' || typeof raw.start !== 'number' || typeof raw.end !== 'number')
    return null
  if (!isRecord(raw.summary))
    return null
  const ranges = Array.isArray(raw.ranges)
    ? raw.ranges.filter((pair): pair is [number, number] =>
        Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'number' && typeof pair[1] === 'number')
    : undefined
  return {
    id: raw.id,
    level: raw.level,
    start: raw.start,
    end: raw.end,
    ...(typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
      ? { createdAt: raw.createdAt }
      : {}),
    policy: typeof raw.policy === 'string'
      ? raw.policy
      : '[]',
    children: Array.isArray(raw.children)
      ? raw.children.filter((c): c is string => typeof c === 'string')
      : [],
    source: raw.source === 'no-activity'
      ? 'no-activity'
      : 'model',
    toolCount: typeof raw.toolCount === 'number'
      ? raw.toolCount
      : 0,
    covered: typeof raw.covered === 'number'
      ? raw.covered
      : 0,
    contextSeq: typeof raw.contextSeq === 'number'
      ? raw.contextSeq
      : 0,
    ...(typeof raw.workMs === 'number' && Number.isFinite(raw.workMs)
      ? { workMs: raw.workMs }
      : {}),
    ...(ranges === undefined
      ? {}
      : { ranges }),
    summary: {
      progress: stringList(raw.summary.progress),
      uncertainties: stringList(raw.summary.uncertainties),
      userActions: stringList(raw.summary.userActions),
    },
  }
}

/** Parse the host `timeline` projection wire payload safely. */
export function parseTimelineView(raw: unknown): TimelineView | null {
  if (!isRecord(raw) || !Array.isArray(raw.trees))
    return null
  const trees = raw.trees.map(asTree).filter((item): item is TimelineTree => item !== null)
  const annotations = Array.isArray(raw.annotations)
    ? raw.annotations.map(asAnnotation).filter((item): item is TimelineAnnotation => item !== null)
    : []
  const reports = Array.isArray(raw.reports)
    ? raw.reports.map(asReport).filter((item): item is TimelineReport => item !== null)
    : []
  return {
    trees,
    annotations,
    activeTreeId: typeof raw.activeTreeId === 'string'
      ? raw.activeTreeId
      : null,
    reports,
    error: typeof raw.error === 'string'
      ? raw.error
      : null,
  }
}

function emptyParts(): TimelineProgressParts {
  return {
    done: { fraction: 0, leaves: 0, titles: [] },
    active: { fraction: 0, leaves: 0, titles: [] },
    pending: { fraction: 0, leaves: 0, titles: [] },
    blocked: { fraction: 0, leaves: 0, titles: [] },
  }
}

function remainderState(status: TimelineStatus): 'active' | 'pending' | 'blocked' {
  return status === 'active' || status === 'blocked'
    ? status
    : 'pending'
}

/**
 * Exact port of `@deepseek-ai/dsh-timeline` `measureAll`:
 * computes weighted completion, status rollup, serial/parallel remaining work,
 * and optional 4-segment breakdown (`ProgressParts`) for every task and the virtual root (`null`).
 */
export function measureAll(
  tasks: readonly TimelineTask[],
  withParts = false,
): ReadonlyMap<string | null, TimelineMeasure> {
  const children = new Map<string | null, TimelineTask[]>()
  for (const task of tasks) {
    if (task.status === 'retired')
      continue
    const siblings = children.get(task.parent)
    if (siblings === undefined)
      children.set(task.parent, [task])
    else siblings.push(task)
  }
  const result = new Map<string | null, TimelineMeasure>()
  const visited = new Set<string | null>()
  const visit = (id: string | null, mode: TimelineMode): TimelineMeasure | undefined => {
    if (visited.has(id))
      return undefined
    visited.add(id)
    const rows = children.get(id)
    if (rows === undefined || rows.length === 0)
      return undefined
    const values = rows.map((task) => {
      const value = visit(task.id, task.mode) ?? {
        progress: task.status === 'done'
          ? 1
          : Math.min(1, task.done[0] / task.done[1]),
        remaining: task.status === 'done'
          ? 0
          : task.remaining,
        status: task.status,
      }
      if (withParts && value.parts === undefined) {
        value.parts = emptyParts()
        value.parts.done.fraction = value.progress
        value.parts[remainderState(value.status)].fraction = 1 - value.progress
        const part = value.parts[value.status === 'done'
          ? 'done'
          : remainderState(value.status)]
        part.leaves = 1
        part.titles = [task.title]
      }
      result.set(task.id, value)
      return { task, value }
    })
    const largest = Math.max(...rows.map(task => task.timeShare))
    const total = values.reduce((sum, { task }) => sum + task.timeShare / largest, 0)
    const states = values.map(({ value }) => value.status)
    const status: TimelineStatus = states.every(state => state === 'done')
      ? 'done'
      : states.includes('active')
        ? 'active'
        : states.includes('blocked')
          ? 'blocked'
          : states.includes('paused')
            ? 'paused'
            : 'pending'
    const durations = values.map(({ value }) => value.remaining ?? 0)
    const value: TimelineMeasure = {
      progress:
        status === 'done'
          ? 1
          : Math.min(
              0.9999,
              values.reduce(
                (sum, { task, value: item }) => sum + (task.timeShare / largest) * item.progress,
                0,
              ) / total,
            ),
      remaining: values.some(({ value: item }) => item.remaining === null)
        ? null
        : mode === 'parallel'
          ? Math.max(...durations)
          : durations.reduce((sum, duration) => sum + duration, 0),
      status,
    }
    if (withParts) {
      const parts = emptyParts()
      for (const { task, value: item } of values) {
        const childParts = item.parts!
        for (const state of PROGRESS_STATES) {
          const part = childParts[state]
          parts[state].fraction += (task.timeShare / largest / total) * part.fraction
          parts[state].leaves += part.leaves
          parts[state].titles.push(...part.titles.slice(0, 6 - parts[state].titles.length))
        }
      }
      parts.done.fraction = value.progress
      const rest = parts.active.fraction + parts.pending.fraction + parts.blocked.fraction
      for (const state of ['active', 'pending', 'blocked'] as const) {
        parts[state].fraction = rest === 0
          ? 0
          : (parts[state].fraction / rest) * (1 - value.progress)
      }
      if (rest === 0)
        parts[remainderState(status)].fraction = 1 - value.progress
      value.parts = parts
    }
    result.set(id, value)
    return value
  }
  visit(null, 'serial')
  return result
}

/** Effective priority of each task (inherits ancestor priority unless overridden). */
export function prioritiesOf(tasks: readonly TimelineTask[]): ReadonlyMap<string, TimelinePriority | null> {
  const byId = new Map(tasks.map(task => [task.id, task]))
  const result = new Map<string, TimelinePriority | null>()
  const visiting = new Set<string>()
  const visit = (task: TimelineTask): TimelinePriority | null => {
    if (result.has(task.id))
      return result.get(task.id) ?? null
    if (visiting.has(task.id))
      return task.priority
    visiting.add(task.id)
    const parent = task.parent === null
      ? undefined
      : byId.get(task.parent)
    const priority = task.priority ?? (parent === undefined
      ? null
      : visit(parent))
    visiting.delete(task.id)
    result.set(task.id, priority)
    return priority
  }
  for (const task of tasks) visit(task)
  return result
}

function sameControlTarget(left: TimelineAnnotationTarget, right: TimelineAnnotationTarget): boolean {
  return (
    left.kind === right.kind
    && left.kind !== 'report'
    && right.kind !== 'report'
    && left.tree === right.tree
    && (left.kind !== 'task' || (right.kind === 'task' && left.task === right.task))
  )
}

export function latestControl(
  annotations: readonly TimelineAnnotation[],
  target: TimelineControlTarget,
): TimelineAnnotation | undefined {
  return annotations.findLast(item => item.control !== undefined && sameControlTarget(item.target, target))
}

export function controlTargetsOverlap(
  left: TimelineAnnotationTarget,
  right: TimelineAnnotationTarget,
  trees: readonly TimelineTree[],
): boolean {
  if (left.kind === 'report' || right.kind === 'report' || left.tree !== right.tree)
    return false
  if (left.kind === 'tree' || right.kind === 'tree')
    return true
  const tree = trees.find(item => item.id === left.tree)
  const contains = (parent: string, child: string): boolean => {
    const seen = new Set<string>()
    let id: string | null = child
    while (id !== null && !seen.has(id)) {
      if (id === parent)
        return true
      seen.add(id)
      id = tree?.tasks.find(task => task.id === id)?.parent ?? null
    }
    return false
  }
  return contains(left.task, right.task) || contains(right.task, left.task)
}

export function pendingControl(
  annotations: readonly TimelineAnnotation[],
  target: TimelineControlTarget,
  trees: readonly TimelineTree[],
  now: number,
): TimelineAnnotation | undefined {
  return annotations.findLast(
    item =>
      item.control?.outcome === null
      && now - item.createdAt < CONTROL_WAIT_MS
      && controlTargetsOverlap(item.target, target, trees),
  )
}

/** Keep incomplete work below 100% at the chosen precision. */
export function formatProgress(value: number, decimals: TimelineProgressPrecision = 2): string {
  const percent = Math.max(0, Math.min(1, value)) * 100
  return Math.min(percent, value < 1
    ? 100 - 10 ** -decimals
    : 100).toFixed(decimals)
}

export function formatWeight(weight: number): string {
  return String(Number(weight.toFixed(2)))
}

export function savedPeriod(report: TimelineReport): number | undefined {
  try {
    const parsed: unknown = JSON.parse(report.policy)
    if (!Array.isArray(parsed) || report.level < 0 || report.level >= parsed.length)
      return undefined
    let period = 1
    for (let i = 0; i <= report.level; i++) {
      const value = parsed[i]
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
        return undefined
      period = i === 0
        ? value
        : Math.round(period * value)
    }
    return period
  }
  catch {
    return undefined
  }
}

export function reportPeriods(cadence: { intervalMs: number, rollupFactors: readonly number[] }): number[] {
  const periods = [cadence.intervalMs]
  let period = cadence.intervalMs
  for (const factor of cadence.rollupFactors) {
    period = Math.round(period * factor)
    periods.push(period)
  }
  return periods
}

export function formatPeriod(ms: number): string {
  const [unit, size] = ms >= 86_400_000
    ? ['d', 86_400_000] as const
    : ms >= 3_600_000
      ? ['h', 3_600_000] as const
      : ms >= 60_000
        ? ['m', 60_000] as const
        : ['s', 1_000] as const
  return `${Number((ms / size).toFixed(2))}${unit}`
}

export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60)
    return `${seconds}s`
  if (seconds < 3600)
    return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
  const hours = Math.floor(seconds / 3600)
  if (hours < 24)
    return `${hours}h ${Math.floor((seconds % 3600) / 60)}m`
  const days = Math.floor(hours / 24)
  const remHours = hours % 24
  return remHours > 0
    ? `${days}d ${remHours}h`
    : `${days}d`
}

export function formatMinutes(minutes: number): string {
  if (minutes < 1)
    return '<1m'
  if (minutes < 60)
    return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    const remMin = minutes % 60
    return remMin > 0
      ? `${hours}h ${remMin}m`
      : `${hours}h`
  }
  const days = Math.floor(hours / 24)
  const remHours = hours % 24
  return remHours > 0
    ? `${days}d ${remHours}h`
    : `${days}d`
}

export function formatRelativeTime(ms: number, now: number, zh: boolean): string {
  if (!Number.isFinite(ms) || ms <= 0)
    return ''
  const diffSec = Math.max(0, Math.floor((now - ms) / 1000))
  if (diffSec < 60)
    return zh ? '刚刚' : 'just now'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) {
    return zh
      ? `${diffMin}m前`
      : `${diffMin}m ago`
  }
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) {
    return zh
      ? `${diffHr}h前`
      : `${diffHr}h ago`
  }
  const diffDay = Math.floor(diffHr / 24)
  return zh
    ? `${diffDay}d前`
    : `${diffDay}d ago`
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function formatDateTimeRange(start: number, end: number): string {
  const s = new Date(start)
  const e = new Date(end)
  const sClock = `${pad2(s.getHours())}:${pad2(s.getMinutes())}`
  const eClock = `${pad2(e.getHours())}:${pad2(e.getMinutes())}`
  if (s.toDateString() === e.toDateString()) {
    return `${sClock} – ${eClock}`
  }
  const sDate = `${pad2(s.getMonth() + 1)}/${pad2(s.getDate())}`
  const eDate = `${pad2(e.getMonth() + 1)}/${pad2(e.getDate())}`
  return `${sDate} ${sClock} – ${eDate} ${eClock}`
}

export interface TreeTimingEstimate {
  elapsedMs: number
  activeWorkMs: number | null
  remainingMs: number | null
  estimatedEndAt: number | null
  estimatedTotalMs: number | null
  working: boolean
  showEstimate: boolean
  estimateBasis: 'explicit' | 'active' | 'elapsed' | 'none'
}

export interface ReportEffectiveWindow {
  start: number
  end: number
  isBurst: boolean
}

/**
 * Resolve the actual active execution window of a report.
 * When `report.ranges` is present, its min..max reflects the real turn burst
 * rather than the multi-day idle watermark stored in `report.start .. report.end`.
 */
export function reportEffectiveWindow(
  report: Pick<TimelineReport, 'start' | 'end' | 'ranges'>,
): ReportEffectiveWindow {
  if (report.ranges !== undefined && report.ranges.length > 0) {
    const sorted = [...report.ranges].sort((a, b) => a[1] - b[1])
    const latest = sorted[sorted.length - 1]!
    if (latest[1] >= latest[0]) {
      return { start: latest[0], end: latest[1], isBurst: true }
    }
  }
  return { start: report.start, end: report.end, isBurst: false }
}

const ACTIVE_BURST_GAP_MS = 20 * MINUTE_MS

function sumClusteredTimestamps(stamps: number[]): number {
  if (stamps.length < 2)
    return 0
  stamps.sort((a, b) => a - b)
  let total = 0
  let burstStart = stamps[0]!
  let burstEnd = stamps[0]!
  for (let i = 1; i < stamps.length; i += 1) {
    const ts = stamps[i]!
    if (ts - burstEnd <= ACTIVE_BURST_GAP_MS) {
      burstEnd = ts
    }
    else {
      total += Math.max(0, burstEnd - burstStart)
      burstStart = ts
      burstEnd = ts
    }
  }
  total += Math.max(0, burstEnd - burstStart)
  return total
}

/**
 * Compute actual active agent work duration for a plan, excluding multi-hour/day
 * idle hiatuses between sessions.
 */
export function computeActiveWorkMs(
  tree: TimelineTree,
  reports: readonly TimelineReport[],
  working: boolean,
  now: number,
): number | null {
  const relevantReports = reports.filter((report) => {
    if (report.source === 'no-activity')
      return false
    const win = reportEffectiveWindow(report)
    return win.end >= tree.createdAt - MINUTE_MS
  })

  if (relevantReports.length > 0) {
    const roots = buildReportHierarchy(relevantReports)
    let reportWork = 0
    let latestReportEnd = 0
    for (const { report } of roots) {
      const win = reportEffectiveWindow(report)
      if (win.end > latestReportEnd)
        latestReportEnd = win.end
      if (report.workMs !== undefined && report.workMs > 0) {
        reportWork += report.workMs
      }
      else if (report.ranges !== undefined && report.ranges.length > 0) {
        for (const [from, to] of report.ranges) {
          reportWork += Math.max(0, to - from)
        }
      }
    }
    if (reportWork > 0) {
      const postStamps: number[] = []
      for (const task of tree.tasks) {
        if (task.status === 'retired')
          continue
        if (task.updatedAt > latestReportEnd)
          postStamps.push(task.updatedAt)
        for (const rev of task.history) {
          if (rev.at > latestReportEnd)
            postStamps.push(rev.at)
        }
      }
      if (working && now > latestReportEnd && postStamps.length > 0) {
        postStamps.push(now)
      }
      return reportWork + sumClusteredTimestamps(postStamps)
    }
  }

  const stamps: number[] = []
  if (tree.createdAt > 0)
    stamps.push(tree.createdAt)
  for (const task of tree.tasks) {
    if (task.status === 'retired')
      continue
    if (task.createdAt > 0)
      stamps.push(task.createdAt)
    if (task.updatedAt > 0)
      stamps.push(task.updatedAt)
    for (const rev of task.history) {
      if (rev.at > 0)
        stamps.push(rev.at)
    }
  }
  if (working && now > 0)
    stamps.push(now)
  const clustered = sumClusteredTimestamps(stamps)
  return clustered > 0
    ? clustered
    : null
}

export function estimateTreeTiming(
  tree: TimelineTree,
  overall: TimelineMeasure | undefined,
  running: boolean,
  now: number,
  reports: readonly TimelineReport[] = [],
): TreeTimingEstimate {
  const working = overall?.status === 'active' && running
  const showEstimate = overall !== undefined && overall.status !== 'done'
  const observedAt = !working
    ? Math.max(tree.createdAt, ...tree.tasks.map(item => item.updatedAt))
    : now
  const elapsedMs = Math.max(0, observedAt - tree.createdAt)
  const activeWorkMs = computeActiveWorkMs(tree, reports, working, now)
  let remainingMs: number | null = null
  let estimateBasis: TreeTimingEstimate['estimateBasis'] = 'none'
  if (overall !== undefined) {
    if (overall.status === 'done') {
      remainingMs = 0
    }
    else if (overall.remaining !== null && overall.remaining > 0) {
      remainingMs = overall.remaining
      estimateBasis = 'explicit'
    }
    else if (overall.progress > 0) {
      const useActive = activeWorkMs !== null && activeWorkMs > 0 && elapsedMs > activeWorkMs * 3
      const basisMs = useActive ? activeWorkMs : elapsedMs
      if (basisMs > 0) {
        remainingMs = (basisMs * (1 - overall.progress)) / overall.progress
        estimateBasis = useActive ? 'active' : 'elapsed'
      }
    }
  }
  const estimatedEndAt = working && remainingMs !== null
    ? now + remainingMs
    : null
  const baseForTotal = estimateBasis === 'active' && activeWorkMs !== null
    ? activeWorkMs
    : elapsedMs
  const estimatedTotalMs = remainingMs !== null
    ? baseForTotal + remainingMs
    : null
  return {
    elapsedMs,
    activeWorkMs,
    remainingMs,
    estimatedEndAt,
    estimatedTotalMs,
    working,
    showEstimate,
    estimateBasis,
  }
}

/**
 * Distribute remaining time budget from plan root (`null`) down through
 * serial and parallel subtrees onto unfinished non-retired tasks.
 */
export function estimateTaskRemainingMap(
  tree: TimelineTree,
  measures: ReadonlyMap<string | null, TimelineMeasure>,
  planRemainingMs: number | null,
): ReadonlyMap<string, number> {
  const result = new Map<string, number>()
  const activeTasks = tree.tasks.filter(task => task.status !== 'retired')
  const childrenByParent = new Map<string | null, TimelineTask[]>()
  for (const task of activeTasks) {
    const list = childrenByParent.get(task.parent)
    if (list === undefined)
      childrenByParent.set(task.parent, [task])
    else list.push(task)
  }

  const measureOf = (task: TimelineTask): TimelineMeasure => measures.get(task.id) ?? {
    progress: task.status === 'done'
      ? 1
      : Math.min(1, task.done[0] / task.done[1]),
    remaining: task.status === 'done'
      ? 0
      : task.remaining,
    status: task.status,
  }

  const allocate = (parentId: string | null, mode: TimelineMode, budget: number | null): void => {
    const children = childrenByParent.get(parentId) ?? []
    if (children.length === 0)
      return

    const unfinished = children
      .map(child => ({
        child,
        measure: measureOf(child),
      }))
      .filter(({ measure }) => measure.status !== 'done')

    if (unfinished.length === 0)
      return

    const efforts = unfinished.map(({ child, measure }) => ({
      child,
      measure,
      effort: Math.max(0, child.timeShare * (1 - measure.progress)),
    }))
    const sumEffort = efforts.reduce((sum, item) => sum + item.effort, 0)
    const maxEffort = efforts.reduce((max, item) => Math.max(max, item.effort), 0)

    for (const { child, measure, effort } of efforts) {
      let childBudget: number | null = null
      if (measure.remaining !== null && measure.remaining > 0) {
        childBudget = measure.remaining
      }
      else if (budget !== null && budget > 0) {
        if (mode === 'parallel') {
          childBudget = maxEffort > 0
            ? budget * (effort / maxEffort)
            : budget / unfinished.length
        }
        else {
          childBudget = sumEffort > 0
            ? budget * (effort / sumEffort)
            : budget / unfinished.length
        }
      }
      if (childBudget !== null && childBudget > 0) {
        result.set(child.id, childBudget)
      }
      if ((childrenByParent.get(child.id)?.length ?? 0) > 0) {
        allocate(child.id, child.mode, childBudget)
      }
    }
  }

  allocate(null, 'serial', planRemainingMs)
  return result
}

export interface TimelineWindowTaskEvent {
  treeId: string
  treeTitle: string
  taskId: string
  taskTitle: string
  status: TimelineStatus
  fromProgress: number | null
  toProgress: number
  at: number
  note: string
}

/** Find tasks whose revision history or update timestamp falls inside the report's active window. */
export function correlateTasksForReport(
  trees: readonly TimelineTree[],
  report: Pick<TimelineReport, 'start' | 'end' | 'ranges'>,
): TimelineWindowTaskEvent[] {
  const collect = (rangeStart: number, rangeEnd: number): TimelineWindowTaskEvent[] => {
    const byKey = new Map<string, TimelineWindowTaskEvent>()
    for (const tree of trees) {
      for (const task of tree.tasks) {
        if (task.status === 'retired')
          continue
        const key = `${tree.id}:${task.id}`
        const inRange = task.history
          .filter(rev => rev.at >= rangeStart && rev.at <= rangeEnd)
          .sort((a, b) => a.at - b.at)
        if (inRange.length > 0) {
          const earliest = inRange[0]!
          const latest = inRange[inRange.length - 1]!
          byKey.set(key, {
            treeId: tree.id,
            treeTitle: tree.title,
            taskId: task.id,
            taskTitle: task.title,
            status: latest.status,
            fromProgress: earliest.previousProgress,
            toProgress: latest.progress,
            at: latest.at,
            note: latest.note || task.note,
          })
        }
        else if (task.updatedAt >= rangeStart && task.updatedAt <= rangeEnd) {
          byKey.set(key, {
            treeId: tree.id,
            treeTitle: tree.title,
            taskId: task.id,
            taskTitle: task.title,
            status: task.status,
            fromProgress: null,
            toProgress: task.status === 'done'
              ? 1
              : Math.min(1, task.done[0] / task.done[1]),
            at: task.updatedAt,
            note: task.note,
          })
        }
      }
    }
    return Array.from(byKey.values()).sort((a, b) => b.at - a.at)
  }

  const win = reportEffectiveWindow(report)
  if (win.isBurst) {
    const burstMatches = collect(win.start - 2 * MINUTE_MS, win.end + 2 * MINUTE_MS)
    if (burstMatches.length > 0)
      return burstMatches
  }
  return collect(report.start, report.end)
}

/** Find active reports whose time window contains any revision or activity timestamp of `task`. */
export function correlateReportsForTask(
  task: TimelineTask,
  reports: readonly TimelineReport[],
): TimelineReport[] {
  const stamps: number[] = []
  for (const rev of task.history) {
    if (rev.at > 0)
      stamps.push(rev.at)
  }
  if (task.updatedAt > 0)
    stamps.push(task.updatedAt)
  if ((task.status === 'active' || task.status === 'pending') && task.createdAt > 0) {
    stamps.push(task.createdAt)
  }
  if (stamps.length === 0)
    return []
  return reports
    .filter(report => report.source !== 'no-activity' && stamps.some(ts => ts >= report.start && ts <= report.end))
    .sort((a, b) => (b.end !== a.end
      ? b.end - a.end
      : a.level - b.level))
}

export interface TimelineReportBranch {
  report: TimelineReport
  children: TimelineReportBranch[]
}

/**
 * Group reports by rollup hierarchy: higher-level reports contain their child
 * reports when present in `reports`, while unrolled newest reports appear at root.
 */
export function buildReportHierarchy(reports: readonly TimelineReport[]): TimelineReportBranch[] {
  const byId = new Map(reports.map(report => [report.id, report]))
  const nestedIds = new Set<string>()
  for (const report of reports) {
    for (const childId of report.children) {
      if (childId !== report.id && byId.has(childId))
        nestedIds.add(childId)
    }
  }
  const buildBranch = (report: TimelineReport, ancestors: Set<string>): TimelineReportBranch => {
    const nextAncestors = new Set(ancestors)
    nextAncestors.add(report.id)
    const childBranches: TimelineReportBranch[] = []
    for (const childId of report.children) {
      if (nextAncestors.has(childId))
        continue
      const child = byId.get(childId)
      if (child !== undefined)
        childBranches.push(buildBranch(child, nextAncestors))
    }
    childBranches.sort((a, b) => b.report.end - a.report.end)
    return { report, children: childBranches }
  }
  return reports
    .filter(report => !nestedIds.has(report.id))
    .sort((a, b) => b.end - a.end)
    .map(report => buildBranch(report, new Set()))
}

export interface UnwrappedReportRollup {
  primary: TimelineReport
  collapsedLevels: number[]
  subBranches: TimelineReportBranch[]
  /** Direct child branches of `primary`, preserved so the user can always expand rollup hierarchy on demand. */
  inspectableChildren: TimelineReportBranch[]
}

/**
 * Collapse degenerate 1-to-1 single-child rollup chains (e.g. a 4h rollup wrapping
 * a single 1h rollup wrapping a single 15m report over the exact same single turn)
 * so the timeline never displays 3 stacked copies of the same summary, while keeping
 * `inspectableChildren` available for on-demand hierarchy inspection.
 */
export function unwrapDegenerateRollup(branch: TimelineReportBranch): UnwrappedReportRollup {
  const collapsedLevels: number[] = []
  let cursor = branch
  while (cursor.children.length === 1) {
    const child = cursor.children[0]!
    const sameFirstLine = (cursor.report.summary.progress[0] ?? '').trim()
      === (child.report.summary.progress[0] ?? '').trim()
    const curWin = reportEffectiveWindow(cursor.report)
    const childWin = reportEffectiveWindow(child.report)
    const sameBurst = curWin.start === childWin.start && curWin.end === childWin.end
      && cursor.report.toolCount === child.report.toolCount
    if (!sameFirstLine && !sameBurst)
      break
    collapsedLevels.push(child.report.level)
    cursor = child
  }
  return {
    primary: branch.report,
    collapsedLevels,
    subBranches: cursor.children,
    inspectableChildren: branch.children,
  }
}

export interface TimelineStageSegment {
  id: string
  title: string
  index: number
  status: TimelineStatus
  progress: number
  weightShare: number
  doneLeaves: number
  totalLeaves: number
  isGroup: boolean
  mode: TimelineMode
}

/**
 * Build top-level proportional stage segments for the interactive Stage Ribbon.
 * Respects single-root unwrapping when a lone root group duplicates `tree.title`.
 */
export function buildStageSegments(
  tree: TimelineTree,
  measures: ReadonlyMap<string | null, TimelineMeasure>,
): TimelineStageSegment[] {
  const activeTasks = tree.tasks.filter(task => task.status !== 'retired')
  const childrenByParent = new Map<string | null, TimelineTask[]>()
  for (const task of activeTasks) {
    const list = childrenByParent.get(task.parent)
    if (list === undefined)
      childrenByParent.set(task.parent, [task])
    else list.push(task)
  }

  let topLevel = childrenByParent.get(null) ?? []
  if (
    topLevel.length === 1
    && (childrenByParent.get(topLevel[0]!.id)?.length ?? 0) > 0
    && topLevel[0]!.title.trim() === tree.title.trim()
  ) {
    topLevel = childrenByParent.get(topLevel[0]!.id) ?? []
  }
  if (topLevel.length === 0)
    return []

  const countLeaves = (taskId: string): { done: number, total: number } => {
    const kids = childrenByParent.get(taskId) ?? []
    if (kids.length === 0) {
      const leaf = activeTasks.find(item => item.id === taskId)
      return {
        done: leaf?.status === 'done'
          ? 1
          : 0,
        total: 1,
      }
    }
    let done = 0
    let total = 0
    for (const kid of kids) {
      const sub = countLeaves(kid.id)
      done += sub.done
      total += sub.total
    }
    return { done, total }
  }

  const totalShare = topLevel.reduce((sum, item) => sum + item.timeShare, 0)
  return topLevel.map((task, idx) => {
    const measure = measures.get(task.id) ?? {
      progress: task.status === 'done'
        ? 1
        : Math.min(1, task.done[0] / task.done[1]),
      remaining: task.status === 'done'
        ? 0
        : task.remaining,
      status: task.status,
    }
    const counts = countLeaves(task.id)
    return {
      id: task.id,
      title: task.title,
      index: idx + 1,
      status: measure.status,
      progress: measure.progress,
      weightShare: totalShare > 0
        ? task.timeShare / totalShare
        : 1 / topLevel.length,
      doneLeaves: counts.done,
      totalLeaves: counts.total,
      isGroup: (childrenByParent.get(task.id)?.length ?? 0) > 0,
      mode: task.mode,
    }
  })
}

export interface AnnotationStatusMeta {
  labelKey:
    | 'timelineControlApplied'
    | 'timelineTaskCompleted'
    | 'timelineControlUnavailable'
    | 'timelineControlAnswered'
    | 'timelineControlSuperseded'
    | 'timelineControlWaiting'
    | 'timelineControlDeliveryUnknown'
    | 'timelineAnnotationOpen'
    | 'timelineAnnotationResolved'
  tone: 'success' | 'warning' | 'neutral' | 'info'
}

export function annotationStatusMeta(annotation: TimelineAnnotation): AnnotationStatusMeta {
  if (annotation.control !== undefined) {
    const key = annotation.control.outcome?.status
      ?? (annotation.control.delivery === 'unknown'
        ? 'unknown'
        : 'waiting')
    switch (key) {
      case 'applied': return { labelKey: 'timelineControlApplied', tone: 'success' }
      case 'completed': return { labelKey: 'timelineTaskCompleted', tone: 'success' }
      case 'unavailable': return { labelKey: 'timelineControlUnavailable', tone: 'warning' }
      case 'answered': return { labelKey: 'timelineControlAnswered', tone: 'warning' }
      case 'superseded': return { labelKey: 'timelineControlSuperseded', tone: 'neutral' }
      case 'unknown': return { labelKey: 'timelineControlDeliveryUnknown', tone: 'warning' }
      case 'waiting': return { labelKey: 'timelineControlWaiting', tone: 'info' }
    }
  }
  return annotation.reply === null
    ? { labelKey: 'timelineAnnotationOpen', tone: 'info' }
    : { labelKey: 'timelineAnnotationResolved', tone: 'success' }
}

export interface CheckpointPreview {
  title: string
  taskCount: number
  progress: number
}

/** Validate a `.timeline.json` file client-side before sending to `/timeline` import RPC. */
export function validateCheckpointPreview(content: string): CheckpointPreview {
  if (new TextEncoder().encode(content).byteLength > CHECKPOINT_BYTES) {
    throw new Error('Timeline checkpoint exceeds 2 MiB')
  }
  const parsed: unknown = JSON.parse(content)
  if (!isRecord(parsed) || parsed.format !== 'dsh-timeline-tree' || parsed.version !== 1) {
    throw new Error('Invalid Timeline checkpoint format')
  }
  if (typeof parsed.title !== 'string' || parsed.title.trim().length === 0) {
    throw new Error('Invalid Timeline checkpoint title')
  }
  if (!Array.isArray(parsed.tasks) || parsed.tasks.length > 1000) {
    throw new Error('Invalid Timeline checkpoint tasks')
  }
  const tasks = parsed.tasks.map((raw, index) => {
    if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.title !== 'string') {
      throw new Error(`Invalid task at index ${index}`)
    }
    return asTask({ ...raw, timeShare: raw.weight ?? 1 })!
  })
  const progress = tasks.length === 0
    ? 0
    : (measureAll(tasks).get(null)?.progress ?? 0)
  return {
    title: parsed.title.trim(),
    taskCount: tasks.length,
    progress,
  }
}

export function minuteAt(time: number): number {
  return Math.floor(time / MINUTE_MS) * MINUTE_MS
}
