/**
 * Unified Timeline graph/tree model: transforms one `TimelineTree` +
 * `measureAll` + `prioritiesOf` + discussion counts + fold/collapse sets
 * into a single pre-order list of nodes (`plan`, `task`, `fold`) consumed by
 * BOTH `TimelineGraph` and `TimelineTree` so switching views preserves fold
 * and collapse states identically.
 */
import type { TimelineFoldLevel } from '../../shared/prefs-shared.ts'
import type {
  TimelineAnnotation,
  TimelineMeasure,
  TimelineMode,
  TimelinePriority,
  TimelineStatus,
  TimelineTask,
  TimelineTree,
} from './model.ts'

export interface TimelinePlanNode {
  kind: 'plan'
  id: string
  parentId: undefined
  depth: 0
  tree: TimelineTree
  status: TimelineStatus
  measure: TimelineMeasure
  leafDone: number
  leafTotal: number
  discussionCount: number
  unresolvedDiscussionCount: number
}

export interface TimelineTaskNode {
  kind: 'task'
  id: string
  parentId: string
  depth: number
  task: TimelineTask
  measure: TimelineMeasure
  effectivePriority: TimelinePriority | null
  inheritedPriority: TimelinePriority | null
  isGroup: boolean
  childCount: number
  doneLeafCount: number
  totalLeafCount: number
  hasEqualSiblingWeights: boolean
  collapsed: boolean
  siblingIndex: number
  weightShare: number
  estimatedRemainingMs: number | null
  parentMode: TimelineMode
  discussionCount: number
  unresolvedDiscussionCount: number
}

export interface TimelineFoldNode {
  kind: 'fold'
  id: string
  parentId: string
  depth: number
  count: number
  memberIds: readonly string[]
  previews: readonly string[]
  parentMode: TimelineMode
}

export type TimelineGraphNode = TimelinePlanNode | TimelineTaskNode | TimelineFoldNode

export interface TimelineGraphEdge {
  from: string
  to: string
  mode: TimelineMode
  isFold: boolean
}

export function planNodeId(treeId: string): string {
  return `plan:${treeId}`
}

export function foldNodeId(parentKey: string): string {
  return `fold:${parentKey}:done`
}

export type TimelineStatusFilter = 'all' | 'unfinished' | 'active' | 'blocked'

export interface BuildTimelineGraphOptions {
  tree: TimelineTree
  measures: ReadonlyMap<string | null, TimelineMeasure>
  priorities: ReadonlyMap<string, TimelinePriority | null>
  annotations: readonly TimelineAnnotation[]
  /** Preferred fold aggressiveness (`'stage'` collapses completed main tasks + sibling leaves; `'leaf'` folds leaves only; `'none'` disables auto-fold). */
  foldLevel?: TimelineFoldLevel
  statusFilter?: TimelineStatusFilter
  unwrapSingleRoot?: boolean
  foldedIds: ReadonlySet<string>
  expandedGroups: ReadonlySet<string>
  collapsedIds: ReadonlySet<string>
  toggledStageIds?: ReadonlySet<string>
}

/**
 * Build the ordered node list for Outline and Flow views.
 * - `plan` node is always depth 0 (`plan:${tree.id}`)
 * - Retired tasks are excluded (same as `measureAll`)
 * - Optional `statusFilter` keeps matching leaves and their ancestor groups
 * - Optional `unwrapSingleRoot` hoists a lone root group whose title matches
 *   `tree.title` to eliminate triple title repetition and an extra indent level
 * - Completed sibling leaves fold in-place per contiguous run when `statusFilter === 'all'`
 */
export function buildTimelineGraphModel(options: BuildTimelineGraphOptions): TimelineGraphNode[] {
  const {
    tree,
    measures,
    priorities,
    annotations,
    foldLevel = 'stage',
    statusFilter = 'all',
    unwrapSingleRoot = true,
    foldedIds,
    expandedGroups,
    collapsedIds,
    toggledStageIds,
  } = options

  const autoFoldStages = foldLevel === 'stage'
  const autoFoldLeaves = foldLevel === 'stage' || foldLevel === 'leaf'

  const activeTasks = tree.tasks.filter(task => task.status !== 'retired')
  const childrenByParent = new Map<string | null, TimelineTask[]>()
  for (const task of activeTasks) {
    const list = childrenByParent.get(task.parent)
    if (list === undefined)
      childrenByParent.set(task.parent, [task])
    else list.push(task)
  }

  // Determine which tasks match the active status filter (leaves directly, groups if any descendant matches).
  const matchesFilter = (taskId: string): boolean => {
    if (statusFilter === 'all')
      return true
    const kids = childrenByParent.get(taskId) ?? []
    if (kids.length > 0)
      return kids.some(kid => matchesFilter(kid.id))
    const status = measures.get(taskId)?.status ?? activeTasks.find(item => item.id === taskId)?.status ?? 'pending'
    if (statusFilter === 'unfinished')
      return status !== 'done'
    if (statusFilter === 'active')
      return status === 'active'
    if (statusFilter === 'blocked')
      return status === 'blocked' || status === 'paused'
    return true
  }

  const discussionCounts = new Map<string, { total: number, unresolved: number }>()
  let planDiscussions = 0
  let planUnresolved = 0
  for (const note of annotations) {
    if (note.target.kind === 'report' || note.target.tree !== tree.id)
      continue
    const unresolved = note.reply === null && (note.control === undefined || note.control.outcome === null)
    if (note.target.kind === 'tree') {
      planDiscussions += 1
      if (unresolved)
        planUnresolved += 1
    }
    else if (note.target.kind === 'task') {
      const prev = discussionCounts.get(note.target.task) ?? { total: 0, unresolved: 0 }
      prev.total += 1
      if (unresolved)
        prev.unresolved += 1
      discussionCounts.set(note.target.task, prev)
    }
  }

  const leaves = activeTasks.filter(task => (childrenByParent.get(task.id)?.length ?? 0) === 0)
  const leafDone = leaves.filter(task => task.status === 'done').length
  const overall = measures.get(null) ?? {
    progress: 0,
    remaining: null,
    status: 'pending' as const,
  }

  const rootId = planNodeId(tree.id)
  const nodes: TimelineGraphNode[] = [
    {
      kind: 'plan',
      id: rootId,
      parentId: undefined,
      depth: 0,
      tree,
      status: overall.status,
      measure: overall,
      leafDone,
      leafTotal: leaves.length,
      discussionCount: planDiscussions,
      unresolvedDiscussionCount: planUnresolved,
    },
  ]

  const appendChildren = (
    parentTaskId: string | null,
    parentNodeId: string,
    depth: number,
    parentMode: TimelineMode,
  ): void => {
    const allChildren = childrenByParent.get(parentTaskId) ?? []
    const children = statusFilter === 'all'
      ? allChildren
      : allChildren.filter(child => matchesFilter(child.id))
    if (children.length === 0)
      return

    const totalShare = allChildren.reduce((sum, item) => sum + item.timeShare, 0)
    const firstShare = allChildren[0]?.timeShare ?? 1
    const hasEqualSiblingWeights = allChildren.every(item => Math.abs(item.timeShare - firstShare) < 0.001)
    const countSubtreeLeaves = (taskId: string): { done: number, total: number } => {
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
        const sub = countSubtreeLeaves(kid.id)
        done += sub.done
        total += sub.total
      }
      return { done, total }
    }
    const baseGroupId = foldNodeId(parentNodeId)
    const groupExpanded = expandedGroups.has(baseGroupId)
    const doneLeafCandidates = statusFilter === 'all'
      ? children.filter((child) => {
          const hasKids = (childrenByParent.get(child.id)?.length ?? 0) > 0
          const measure = measures.get(child.id)
          const status = measure?.status ?? child.status
          return !hasKids && status === 'done'
        })
      : []

    const shouldAutoFold = autoFoldLeaves && !groupExpanded && doneLeafCandidates.length >= 2
    const foldedSet = new Set<string>()
    for (const child of doneLeafCandidates) {
      if (!groupExpanded && (shouldAutoFold || foldedIds.has(child.id))) {
        foldedSet.add(child.id)
      }
    }

    let foldRun: TimelineTask[] = []
    let runIndex = 0
    const memberPositions = new Map<string, number>()

    const emitTask = (child: TimelineTask, siblingIndex: number): void => {
      const kids = childrenByParent.get(child.id) ?? []
      const isGroup = kids.length > 0
      const measure = measures.get(child.id) ?? {
        progress: child.status === 'done'
          ? 1
          : Math.min(1, child.done[0] / child.done[1]),
        remaining: child.status === 'done'
          ? 0
          : child.remaining,
        status: child.status,
      }
      const effectivePriority = priorities.get(child.id) ?? null
      const inheritedPriority = child.parent === null
        ? null
        : (priorities.get(child.parent) ?? null)
      const counts = discussionCounts.get(child.id)
      const leafCounts = countSubtreeLeaves(child.id)
      const autoCollapseDoneStage = isGroup && depth === 1 && measure.status === 'done' && autoFoldStages && statusFilter === 'all'
      const collapsed = isGroup && statusFilter === 'all'
        ? (autoCollapseDoneStage
            ? !(toggledStageIds?.has(child.id) ?? false)
            : collapsedIds.has(child.id))
        : false
      const explicitRemaining = measure.status !== 'done'
        && measure.remaining !== null
        && measure.remaining > 0
        ? measure.remaining
        : null
      nodes.push({
        kind: 'task',
        id: child.id,
        parentId: parentNodeId,
        depth,
        task: child,
        measure,
        effectivePriority,
        inheritedPriority,
        isGroup,
        childCount: kids.length,
        doneLeafCount: leafCounts.done,
        totalLeafCount: leafCounts.total,
        hasEqualSiblingWeights,
        collapsed,
        siblingIndex,
        weightShare: totalShare > 0
          ? child.timeShare / totalShare
          : 0,
        estimatedRemainingMs: explicitRemaining,
        parentMode,
        discussionCount: counts?.total ?? 0,
        unresolvedDiscussionCount: counts?.unresolved ?? 0,
      })
      if (isGroup && !collapsed) {
        appendChildren(child.id, child.id, depth + 1, child.mode)
      }
    }

    const flushFoldRun = (): void => {
      if (foldRun.length === 0)
        return
      const groupId = runIndex === 0
        ? baseGroupId
        : `${baseGroupId}:${runIndex}`
      runIndex += 1
      if (expandedGroups.has(groupId)) {
        for (const member of foldRun) {
          emitTask(member, memberPositions.get(member.id) ?? 1)
        }
      }
      else {
        nodes.push({
          kind: 'fold',
          id: groupId,
          parentId: parentNodeId,
          depth,
          count: foldRun.length,
          memberIds: foldRun.map(member => member.id),
          previews: foldRun.slice(0, 2).map(member => member.title),
          parentMode,
        })
      }
      foldRun = []
    }

    let siblingIndex = 0
    for (const child of children) {
      siblingIndex += 1
      memberPositions.set(child.id, siblingIndex)
      if (foldedSet.has(child.id)) {
        foldRun.push(child)
        continue
      }
      flushFoldRun()
      emitTask(child, siblingIndex)
    }
    flushFoldRun()
  }

  // Unwrap a lone root container whose title duplicates the plan title so we don't
  // waste an entire indentation level and repeat the plan title three times.
  const topLevel = childrenByParent.get(null) ?? []
  const loneRoot = topLevel.length === 1
    ? topLevel[0]
    : undefined
  const shouldUnwrap = unwrapSingleRoot
    && loneRoot !== undefined
    && (childrenByParent.get(loneRoot.id)?.length ?? 0) > 0
    && loneRoot.title.trim() === tree.title.trim()

  if (shouldUnwrap) {
    appendChildren(loneRoot.id, rootId, 1, loneRoot.mode)
  }
  else {
    appendChildren(null, rootId, 1, 'serial')
  }
  return nodes
}

export function timelineEdges(nodes: readonly TimelineGraphNode[]): TimelineGraphEdge[] {
  const ids = new Set(nodes.map(node => node.id))
  const edges: TimelineGraphEdge[] = []
  for (const node of nodes) {
    if (node.parentId !== undefined && ids.has(node.parentId)) {
      edges.push({
        from: node.parentId,
        to: node.id,
        mode: node.parentMode,
        isFold: node.kind === 'fold',
      })
    }
  }
  return edges
}
