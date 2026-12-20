import type { TimelineAnnotation, TimelineReport, TimelineReportBranch, TimelineStatus, TimelineView, TimelineWindowTaskEvent } from './model.ts'
/**
 * Unified Chronological Stream (`时间脉络`) model.
 *
 * Merges all three timestamped Timeline data streams onto one reverse-chronological
 * axis (newest first):
 * 1. Interval Reports (`TimelineReport`) — using real active burst windows (`report.ranges`)
 *    and collapsing degenerate 1-to-1 single-child rollup chains (`unwrapDegenerateRollup`)
 * 2. Task Milestones (`task.history` revisions & synthetic task transitions) — clustered
 *    into 5-minute work bursts so even fresh (<15m) sessions have a rich, live timeline
 * 3. Discussions & Control Requests (`TimelineAnnotation`) — interleaved at exact timestamps
 *
 * Also computes hiatus dividers (`>= 30m` gaps) and a non-linear Episode Scrubber so
 * multi-day idle gaps never compress active work into invisible 1-pixel specks.
 */
import {
  buildReportHierarchy,
  correlateTasksForReport,
  MINUTE_MS,
  reportEffectiveWindow,

  unwrapDegenerateRollup,
} from './model.ts'

export type ChronicleFilter = 'all' | 'reports' | 'milestones' | 'discussions'

export interface ChronicleMilestoneEvent {
  treeId: string
  treeTitle: string
  taskId: string
  taskTitle: string
  status: TimelineStatus
  fromProgress: number | null
  toProgress: number
  note: string
  at: number
}

export interface ChronicleReportEntry {
  kind: 'report'
  id: string
  at: number
  windowStart: number
  windowEnd: number
  isBurstWindow: boolean
  report: TimelineReport
  collapsedLevels: readonly number[]
  subBranches: readonly TimelineReportBranch[]
  inspectableChildren: readonly TimelineReportBranch[]
  correlatedTasks: readonly TimelineWindowTaskEvent[]
  discussionCount: number
  gapAfterMs: number
}

export interface ChronicleMilestoneEntry {
  kind: 'milestone'
  id: string
  at: number
  startAt: number
  events: readonly ChronicleMilestoneEvent[]
  gapAfterMs: number
}

export interface ChronicleDiscussionEntry {
  kind: 'discussion'
  id: string
  at: number
  annotation: TimelineAnnotation
  gapAfterMs: number
}

export type ChronicleEntry
  = | ChronicleReportEntry
    | ChronicleMilestoneEntry
    | ChronicleDiscussionEntry

export interface ChronicleScrubberSlot {
  id: string
  entryId: string
  at: number
  kind: ChronicleEntry['kind']
  tone: 'active' | 'done' | 'alert' | 'quiet'
  weight: number
  hasGapBefore: boolean
  summary: string
}

export interface ChronicleModel {
  entries: readonly ChronicleEntry[]
  scrubber: readonly ChronicleScrubberSlot[]
  counts: {
    all: number
    reports: number
    milestones: number
    discussions: number
  }
}

export interface BuildChronicleOptions {
  view: TimelineView
  filter: ChronicleFilter
  reportLevelFilter: 'all' | number
  showNoActivity: boolean
}

const MILESTONE_CLUSTER_GAP_MS = 5 * MINUTE_MS
const HIATUS_GAP_MS = 30 * MINUTE_MS
const MAX_SCRUBBER_SLOTS = 24

function collectMilestoneEvents(view: TimelineView): ChronicleMilestoneEvent[] {
  const events: ChronicleMilestoneEvent[] = []
  for (const tree of view.trees) {
    const parents = new Set(
      tree.tasks.filter(task => task.status !== 'retired' && task.parent !== null).map(task => task.parent!),
    )
    for (const task of tree.tasks) {
      if (task.status === 'retired')
        continue
      const isGroup = parents.has(task.id)
      // Skip derived parent group echoes so milestone bursts only report concrete leaf task updates.
      if (isGroup)
        continue
      if (task.history.length > 0) {
        for (const rev of task.history) {
          if (rev.at <= 0)
            continue
          events.push({
            treeId: tree.id,
            treeTitle: tree.title,
            taskId: task.id,
            taskTitle: rev.title || task.title,
            status: rev.status,
            fromProgress: rev.previousProgress,
            toProgress: rev.progress,
            note: rev.note,
            at: rev.at,
          })
        }
      }
      else if (!isGroup && task.updatedAt > 0 && (task.status === 'done' || task.status === 'active' || task.status === 'blocked' || task.status === 'paused')) {
        events.push({
          treeId: tree.id,
          treeTitle: tree.title,
          taskId: task.id,
          taskTitle: task.title,
          status: task.status,
          fromProgress: null,
          toProgress: task.status === 'done'
            ? 1
            : Math.min(1, task.done[0] / task.done[1]),
          note: task.note,
          at: task.updatedAt,
        })
      }
    }
  }
  return events.sort((a, b) => b.at - a.at)
}

function clusterMilestoneEvents(
  events: readonly ChronicleMilestoneEvent[],
): Omit<ChronicleMilestoneEntry, 'gapAfterMs'>[] {
  if (events.length === 0)
    return []
  const sortedAsc = [...events].sort((a, b) => a.at - b.at)
  const clusters: ChronicleMilestoneEvent[][] = []
  for (const ev of sortedAsc) {
    const current = clusters[clusters.length - 1]
    if (current !== undefined && ev.at - current[current.length - 1]!.at <= MILESTONE_CLUSTER_GAP_MS) {
      current.push(ev)
    }
    else {
      clusters.push([ev])
    }
  }
  return clusters.map((cluster, idx) => {
    // Deduplicate same task within one burst, keeping earliest fromProgress and latest state.
    const byTask = new Map<string, ChronicleMilestoneEvent>()
    for (const ev of cluster) {
      const key = `${ev.treeId}:${ev.taskId}`
      const prev = byTask.get(key)
      if (prev === undefined) {
        byTask.set(key, ev)
      }
      else {
        byTask.set(key, {
          ...ev,
          fromProgress: prev.fromProgress ?? ev.fromProgress,
        })
      }
    }
    const merged = Array.from(byTask.values()).sort((a, b) => b.at - a.at)
    const startAt = cluster[0]!.at
    const at = cluster[cluster.length - 1]!.at
    return {
      kind: 'milestone' as const,
      id: `milestone:${at}:${idx}`,
      at,
      startAt,
      events: merged,
    }
  })
}

export function buildChronicleModel(options: BuildChronicleOptions): ChronicleModel {
  const { view, filter, reportLevelFilter, showNoActivity } = options

  const discussionCountsByReport = new Map<string, number>()
  for (const note of view.annotations) {
    if (note.target.kind === 'report') {
      discussionCountsByReport.set(note.target.report, (discussionCountsByReport.get(note.target.report) ?? 0) + 1)
    }
  }

  const visibleReports = [...view.reports]
    .filter((report) => {
      if (!showNoActivity && report.source === 'no-activity')
        return false
      if (reportLevelFilter !== 'all' && report.level !== reportLevelFilter)
        return false
      return true
    })
    .sort((a, b) => b.end - a.end)

  const reportBranches = reportLevelFilter === 'all'
    ? buildReportHierarchy(visibleReports)
    : visibleReports.map(report => ({ report, children: [] as TimelineReportBranch[] }))

  const reportEntries: Omit<ChronicleReportEntry, 'gapAfterMs'>[] = reportBranches.map((branch) => {
    const unwrapped = reportLevelFilter === 'all'
      ? unwrapDegenerateRollup(branch)
      : {
          primary: branch.report,
          collapsedLevels: [],
          subBranches: [],
          inspectableChildren: [],
        }
    const report = unwrapped.primary
    const win = reportEffectiveWindow(report)
    const correlatedTasks = report.source === 'no-activity'
      ? []
      : correlateTasksForReport(view.trees, report)
    return {
      kind: 'report',
      id: `report:${report.id}`,
      at: win.end,
      windowStart: win.start,
      windowEnd: win.end,
      isBurstWindow: win.isBurst,
      report,
      collapsedLevels: unwrapped.collapsedLevels,
      subBranches: unwrapped.subBranches,
      inspectableChildren: unwrapped.inspectableChildren,
      correlatedTasks,
      discussionCount: discussionCountsByReport.get(report.id) ?? 0,
    }
  })

  const allMilestoneEvents = collectMilestoneEvents(view)
  // In unified `'all'` mode, omit task revisions already covered inside a displayed report's active burst window
  // so the user doesn't see duplicate task updates right next to the report card that already chips them.
  const uncoveredMilestoneEvents = allMilestoneEvents.filter((ev) => {
    for (const entry of reportEntries) {
      if (entry.report.source === 'no-activity')
        continue
      if (ev.at >= entry.windowStart - 2 * MINUTE_MS && ev.at <= entry.windowEnd + 2 * MINUTE_MS) {
        return false
      }
    }
    return true
  })

  const allMilestoneClusters = clusterMilestoneEvents(allMilestoneEvents)
  const uncoveredMilestoneClusters = clusterMilestoneEvents(uncoveredMilestoneEvents)

  const discussionEntries: Omit<ChronicleDiscussionEntry, 'gapAfterMs'>[] = [...view.annotations]
    .sort((a, b) => (b.reply?.createdAt ?? b.createdAt) - (a.reply?.createdAt ?? a.createdAt))
    .map(annotation => ({
      kind: 'discussion',
      id: `discussion:${annotation.id}`,
      at: annotation.reply?.createdAt ?? annotation.createdAt,
      annotation,
    }))

  const counts = {
    reports: reportEntries.length,
    milestones: allMilestoneClusters.length,
    discussions: discussionEntries.length,
    all: reportEntries.length + uncoveredMilestoneClusters.length + discussionEntries.length,
  }

  type RawChronicleEntry
    = | Omit<ChronicleReportEntry, 'gapAfterMs'>
      | Omit<ChronicleMilestoneEntry, 'gapAfterMs'>
      | Omit<ChronicleDiscussionEntry, 'gapAfterMs'>

  let rawEntries: RawChronicleEntry[]
  if (filter === 'reports') {
    rawEntries = reportEntries
  }
  else if (filter === 'milestones') {
    rawEntries = allMilestoneClusters
  }
  else if (filter === 'discussions') {
    rawEntries = discussionEntries
  }
  else {
    rawEntries = [
      ...reportEntries,
      ...uncoveredMilestoneClusters,
      ...discussionEntries,
    ]
  }

  rawEntries.sort((a, b) => b.at - a.at)

  const entries: ChronicleEntry[] = rawEntries.map((entry, idx) => {
    const older = rawEntries[idx + 1]
    const entryStart = entry.kind === 'report'
      ? entry.windowStart
      : entry.kind === 'milestone'
        ? entry.startAt
        : entry.at
    const gap = older !== undefined
      ? Math.max(0, entryStart - older.at)
      : 0
    return {
      ...entry,
      gapAfterMs: gap >= HIATUS_GAP_MS
        ? gap
        : 0,
    } as ChronicleEntry
  })

  // Build non-linear Episode Scrubber (oldest -> newest left-to-right).
  const chronoAsc = [...entries].reverse().slice(-MAX_SCRUBBER_SLOTS)
  const scrubber: ChronicleScrubberSlot[] = chronoAsc.map((entry, idx) => {
    const prev = idx > 0
      ? chronoAsc[idx - 1]
      : undefined
    const entryStart = entry.kind === 'report'
      ? entry.windowStart
      : entry.kind === 'milestone'
        ? entry.startAt
        : entry.at
    const hasGapBefore = prev !== undefined && entryStart - prev.at >= HIATUS_GAP_MS

    if (entry.kind === 'report') {
      const hasAlert = entry.report.summary.userActions.length > 0 || entry.report.summary.uncertainties.length > 0
      const tone = entry.report.source === 'no-activity'
        ? 'quiet'
        : hasAlert ? 'alert' : 'active'
      const workSec = (entry.report.workMs ?? Math.max(1000, entry.windowEnd - entry.windowStart)) / 1000
      const weight = workSec >= 900
        ? 4
        : workSec >= 180
          ? 3
          : workSec >= 30
            ? 2
            : 1
      return {
        id: `scrub:${entry.id}`,
        entryId: entry.id,
        at: entry.at,
        kind: 'report',
        tone,
        weight,
        hasGapBefore,
        summary: entry.report.summary.progress[0] ?? '',
      }
    }

    if (entry.kind === 'milestone') {
      const allDone = entry.events.every(ev => ev.status === 'done')
      const anyBlocked = entry.events.some(ev => ev.status === 'blocked')
      const tone = anyBlocked
        ? 'alert'
        : allDone ? 'done' : 'active'
      const weight = Math.min(3, Math.max(1, Math.ceil(entry.events.length / 2)))
      return {
        id: `scrub:${entry.id}`,
        entryId: entry.id,
        at: entry.at,
        kind: 'milestone',
        tone,
        weight,
        hasGapBefore,
        summary: entry.events[0]?.taskTitle ?? '',
      }
    }

    const unresolved = entry.annotation.reply === null
      && (entry.annotation.control === undefined || entry.annotation.control.outcome === null)
    return {
      id: `scrub:${entry.id}`,
      entryId: entry.id,
      at: entry.at,
      kind: 'discussion',
      tone: unresolved ? 'alert' : 'quiet',
      weight: 1,
      hasGapBefore,
      summary: entry.annotation.text,
    }
  })

  return { entries, scrubber, counts }
}
