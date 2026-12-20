import type { KeyboardEvent, ReactNode } from 'react'
import type { TimelineFoldNode, TimelineGraphNode } from './graph-model.ts'
import type { TimelineProgressPrecision, TimelineTask } from './model.ts'
import type { TimelineDetailTarget } from './view-store.ts'
import {
  IconBranchOutlineRegular,
  IconCheckOutlineRegular,
  IconChevronDownOutlineRegular,
  IconChevronRightOutlineRegular,
  IconListPenOutlineRegular,
  IconPauseOutlineRegular,
  IconPlayOutlineRegular,
  StateDot,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import clsx from 'clsx'
/**
 * Unified Timeline Task View (`v7`):
 *
 * Single cohesive hierarchy for ALL tasks (no dual `tree` vs `graph` mode split):
 * - L1 Top-level stages render as crisp `bg-layer-1` section bars with a 2px
 *   bottom progress hairline, chevron toggle, optional weight share, and tabular
 *   progress + leaf count. Completed stages auto-collapse by default under the
 *   highest fold level (`foldLevel === 'stage'`).
 * - L2+ Serial children render on `bg-base` with crisp `border-l2` tree elbow
 *   connectors (`├─` / `└─`), quiet hover quick actions, and subtle 2px left
 *   status indicator on active/blocked leaves.
 * - Parallel groups (`task.mode === 'parallel'`) natively fan out their children
 *   into responsive 2-column side-by-side swimlanes right in place (gracefully
 *   stacking to 1 column on narrow viewports).
 * - Full keyboard navigation (`ArrowUp`/`ArrowDown`/`ArrowLeft`/`ArrowRight`/`Home`/`End`/`Enter`/`Space`).
 */
import { useCallback, useMemo, useRef } from 'react'
import { t } from '../locales/index.ts'
import { useAutoAnimateRef } from '../shell/use-auto-animate.ts'
import { EmptyState, IconButton, StatusBadge } from '../ui/index.ts'
import {
  formatMinutes,
  formatProgress,
  MINUTE_MS,

} from './model.ts'
import { priorityBadgeTone, timelineDotState, timelineStatusBadgeTone, timelineStatusLabel } from './segmented-progress.tsx'
import headerCss from './timeline-header.module.css'
import css from './timeline-tree.module.css'

function TreeLevel({
  items,
  visible,
  parallel = false,
}: {
  items: readonly ReactNode[]
  visible: boolean
  parallel?: boolean
}): ReactNode {
  const ref = useRef<HTMLDivElement>(null)
  useAutoAnimateRef(ref, visible)
  return (
    <div
      className={parallel ? css.parallelGrid : css.treeKids}
      data-flow-mode={parallel ? 'parallel' : 'serial'}
      ref={ref}
    >
      {items}
    </div>
  )
}

export interface TimelineTreeProps {
  visible?: boolean
  treeId: string
  nodes: readonly TimelineGraphNode[]
  decimals: TimelineProgressPrecision
  selectedKey?: string
  autoFoldStages?: boolean
  onSelectTarget: (target: TimelineDetailTarget) => void
  onQuickComment?: (target: TimelineDetailTarget) => void
  onQuickControl?: (task: TimelineTask, action: 'pause' | 'resume') => void
  onToggleCollapse: (taskId: string, isAutoFoldedDoneStage?: boolean) => void
  onExpandGroup: (group: TimelineFoldNode) => void
}

export function TimelineTree(props: TimelineTreeProps): ReactNode {
  const {
    visible = true,
    treeId,
    nodes,
    decimals,
    selectedKey,
    autoFoldStages = true,
    onSelectTarget,
    onQuickComment,
    onQuickControl,
    onToggleCollapse,
    onExpandGroup,
  } = props

  const bodyRef = useRef<HTMLDivElement>(null)
  useAutoAnimateRef(bodyRef, visible)

  const treeNodes = useMemo(() => nodes.filter(node => node.kind !== 'plan'), [nodes])
  const childrenOf = useMemo(() => {
    const map = new Map<string, TimelineGraphNode[]>()
    const ids = new Set(treeNodes.map(node => node.id))
    for (const node of treeNodes) {
      const parent = node.parentId !== undefined && ids.has(node.parentId)
        ? node.parentId
        : ''
      const list = map.get(parent)
      if (list === undefined)
        map.set(parent, [node])
      else list.push(node)
    }
    return map
  }, [treeNodes])

  const focusAt = useCallback((index: number): void => {
    const items = bodyRef.current?.querySelectorAll<HTMLElement>('[data-timeline-row]') ?? []
    if (items.length === 0)
      return
    items[(index + items.length) % items.length]?.focus()
  }, [])

  const onTreeKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>): void => {
    const items = bodyRef.current?.querySelectorAll<HTMLElement>('[data-timeline-row]') ?? []
    const index = Array.prototype.indexOf.call(items, document.activeElement)
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const row = items[index]
      const nodeId = row?.getAttribute('data-tree-node') ?? undefined
      const expandable = row?.getAttribute('data-tree-expandable') === 'true'
      const collapsed = row?.getAttribute('aria-expanded') === 'false'
      const autoDone = row?.getAttribute('data-auto-done-stage') === 'true'
      event.preventDefault()
      if (event.key === 'ArrowRight') {
        if (nodeId !== undefined && expandable && collapsed) { onToggleCollapse(nodeId, autoDone); return }
        focusAt(index + 1)
        return
      }
      if (nodeId !== undefined && expandable && !collapsed) { onToggleCollapse(nodeId, autoDone); return }
      const level = Number(row?.getAttribute('aria-level') ?? '1')
      for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
        if (Number(items[cursor]?.getAttribute('aria-level') ?? '0') < level) { focusAt(cursor); return }
      }
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      focusAt(index + 1)
    }
    else if (event.key === 'ArrowUp') {
      event.preventDefault()
      focusAt(index < 0
        ? items.length - 1
        : index - 1)
    }
    else if (event.key === 'Home') {
      event.preventDefault()
      focusAt(0)
    }
    else if (event.key === 'End') {
      event.preventDefault()
      focusAt(items.length - 1)
    }
  }, [focusAt, onToggleCollapse])

  const activateOnKey = (event: KeyboardEvent, action: () => void): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      action()
    }
  }

  const renderNode = (
    node: TimelineGraphNode,
    depth: number,
    last: boolean,
    inParallelLane = false,
  ): ReactNode => {
    const children = childrenOf.get(node.id) ?? []
    const isTask = node.kind === 'task'
    const isFold = node.kind === 'fold'
    const collapsed = isTask && node.collapsed
    const childrenAreParallel = isTask && node.isGroup && node.task.mode === 'parallel' && children.length > 1

    const body = isFold
      ? (
          <div
            key={node.id}
            data-timeline-row
            data-graph-node={node.id}
            role="treeitem"
            tabIndex={0}
            aria-level={depth + 1}
            aria-label={`${t('timelineFoldDoneCount', { count: node.count })} · ${t('tasksFoldExpand')}`}
            className={clsx(css.treeRow, css.treeFoldRow)}
            onClick={() => { onExpandGroup(node) }}
            onKeyDown={(event) => { activateOnKey(event, () => { onExpandGroup(node) }) }}
          >
            <span className={css.treeLeadIcon} aria-hidden="true">
              <IconCheckOutlineRegular size={12} />
            </span>
            <span className={css.treeFoldTitle}>{t('timelineFoldDoneCount', { count: node.count })}</span>
            <span className={css.treeFoldPreview} title={node.previews.join(' / ')}>
              {node.previews.join(' / ')}
              {node.count > node.previews.length
                ? ` +${node.count - node.previews.length}`
                : ''}
            </span>
            <span className={css.treeFoldAction}>{t('tasksFoldExpand')}</span>
          </div>
        )
      : isTask
        ? (
            (() => {
              const { task, measure, effectivePriority, isGroup, estimatedRemainingMs } = node
              const status = measure.status
              const settled = status === 'done'
              const selected = selectedKey === `task:${treeId}:${task.id}`
              const autoDoneStage = autoFoldStages && isGroup && node.depth === 1 && settled
              const showNote = !isGroup && task.note !== '' && (status === 'active' || status === 'blocked' || status === 'paused')
              const explicitEta = estimatedRemainingMs !== null && estimatedRemainingMs > 0
                ? `≈${formatMinutes(Math.max(1, Math.round(estimatedRemainingMs / MINUTE_MS)))}`
                : null
              const controlAction: 'pause' | 'resume' = status === 'active'
                ? 'pause'
                : 'resume'

              const isTopStage = isGroup && depth === 0 && !inParallelLane
              const progressPct = Math.round(measure.progress * 100)
              return (
                <div
                  key={node.id}
                  data-timeline-row
                  data-graph-node={node.id}
                  data-timeline-task={task.id}
                  data-task-id={task.id}
                  data-stage-id={node.depth === 1
                    ? task.id
                    : undefined}
                  data-tree-node={task.id}
                  data-tree-expandable={isGroup ? 'true' : undefined}
                  data-auto-done-stage={autoDoneStage ? 'true' : undefined}
                  data-status={status}
                  role="treeitem"
                  tabIndex={0}
                  aria-level={depth + 1}
                  aria-expanded={isGroup
                    ? !collapsed
                    : undefined}
                  aria-current={selected ? 'true' : undefined}
                  aria-label={`${task.title} · ${timelineStatusLabel(status)} · ${formatProgress(measure.progress, decimals)}%`}
                  className={clsx(
                    css.treeRow,
                    isGroup && css.treeGroupRow,
                    isTopStage && css.treeStageBar,
                    isGroup && !isTopStage && css.treeSubGroupRow,
                    selected && css.treeRowSelected,
                    settled && !selected && css.treeRowSettled,
                  )}
                  onClick={() => {
                    if (autoDoneStage && collapsed) {
                      onToggleCollapse(task.id, true)
                    }
                    else {
                      onSelectTarget({ kind: 'task', tree: treeId, task: task.id })
                    }
                  }}
                  onKeyDown={(event) => {
                    activateOnKey(event, () => {
                      if (autoDoneStage && collapsed)
                        onToggleCollapse(task.id, true)
                      else onSelectTarget({ kind: 'task', tree: treeId, task: task.id })
                    })
                  }}
                >
                  {isGroup
                    ? (
                        <IconButton
                          size="sm"
                          className={css.treeCaretBtn}
                          label={t(collapsed ? 'tasksTreeExpandRow' : 'tasksTreeCollapseRow')}
                          title={t(collapsed ? 'tasksTreeExpandRow' : 'tasksTreeCollapseRow')}
                          icon={collapsed
                            ? <IconChevronRightOutlineRegular size={12} />
                            : <IconChevronDownOutlineRegular size={12} />}
                          onClick={(event) => {
                            event.stopPropagation()
                            onToggleCollapse(task.id, autoDoneStage)
                          }}
                        />
                      )
                    : (
                        <span className={css.leafGlyph} data-status={status} aria-hidden="true">
                          {settled
                            ? <IconCheckOutlineRegular size={12} />
                            : <StateDot state={timelineDotState(status)} size={6} />}
                        </span>
                      )}

                  <span className={css.treeContent}>
                    <span className={css.treePrimaryLine}>
                      {isGroup && settled && (
                        <span className={css.stageDoneGlyph} aria-hidden="true">
                          <IconCheckOutlineRegular size={12} />
                        </span>
                      )}
                      <span className={clsx(css.treeTitle, isGroup && css.treeGroupTitle, !isGroup && status === 'active' && css.treeTitleActive)} title={task.title}>
                        {task.title}
                      </span>
                      {effectivePriority !== null && (
                        <StatusBadge tone={priorityBadgeTone(effectivePriority)} surface="soft">
                          {effectivePriority}
                        </StatusBadge>
                      )}
                      {isGroup && task.mode === 'parallel' && (
                        <StatusBadge tone="business" leading={<IconBranchOutlineRegular size={10} />}>
                          {t('timelineModeParallel')}
                        </StatusBadge>
                      )}
                      <span className={css.treeRightCluster}>
                        {isGroup && !node.hasEqualSiblingWeights && node.weightShare > 0 && (
                          <span
                            className={css.stageWeightMeta}
                            title={t('timelineStageWeightShare', {
                              percent: Math.round(node.weightShare * 100),
                            })}
                          >
                            {t('timelineStageWeightShare', {
                              percent: Math.round(node.weightShare * 100),
                            })}
                          </span>
                        )}
                        {!isGroup && task.done[1] > 1 && (
                          <span className={css.quietMonoMeta}>
                            {task.done[0]}
                            /
                            {task.done[1]}
                          </span>
                        )}
                        {!isGroup && (status === 'blocked' || status === 'paused') && (
                          <StatusBadge tone={timelineStatusBadgeTone(status)}>
                            {timelineStatusLabel(status)}
                          </StatusBadge>
                        )}
                        {explicitEta !== null && (
                          <span className={css.quietMonoMeta} title={t('timelineRemaining')}>{explicitEta}</span>
                        )}
                        {node.discussionCount > 0 && (
                          <span className={clsx(css.quietDiscText, node.unresolvedDiscussionCount > 0 && css.quietDiscOpen)}>
                            <IconListPenOutlineRegular size={10} />
                            {node.discussionCount}
                          </span>
                        )}
                        {isGroup && (
                          <span className={css.stageProgressCluster}>
                            <span className={clsx(css.stagePctText, settled && css.stagePctDone)}>
                              {progressPct}
                              %
                            </span>
                            <span className={css.stageCountText}>
                              {node.doneLeafCount}
                              /
                              {node.totalLeafCount}
                            </span>
                          </span>
                        )}
                        <span className={css.rowHoverActions}>
                          {!isGroup && !settled && onQuickControl !== undefined && (
                            <IconButton
                              size="sm"
                              className={css.rowQuickBtn}
                              label={t(controlAction === 'pause'
                                ? 'timelinePauseTask'
                                : 'timelineResumeTask')}
                              title={t(controlAction === 'pause'
                                ? 'timelinePauseTask'
                                : 'timelineResumeTask')}
                              icon={controlAction === 'pause'
                                ? <IconPauseOutlineRegular size={11} />
                                : <IconPlayOutlineRegular size={11} />}
                              onClick={(event) => {
                                event.stopPropagation()
                                onQuickControl(task, controlAction)
                              }}
                            />
                          )}
                          {onQuickComment !== undefined && (
                            <IconButton
                              size="sm"
                              className={css.rowQuickBtn}
                              label={t('timelineQuickComment')}
                              title={t('timelineQuickComment')}
                              icon={<IconListPenOutlineRegular size={11} />}
                              onClick={(event) => {
                                event.stopPropagation()
                                onQuickComment({ kind: 'task', tree: treeId, task: task.id })
                              }}
                            />
                          )}
                        </span>
                      </span>
                    </span>
                    {showNote && (
                      <span className={css.treeSubMeta} title={task.note}>{task.note}</span>
                    )}
                  </span>
                  {isTopStage && (
                    <span className={css.stageUnderlineTrack} aria-hidden="true">
                      <span
                        className={css.stageUnderlineFill}
                        data-status={status}
                        style={{ width: `${progressPct}%` }}
                      />
                    </span>
                  )}
                </div>
              )
            })()
          )
        : null

    const renderedChildren = children.length > 0 && !collapsed
      ? (
          childrenAreParallel
            ? (
                <TreeLevel
                  visible={visible}
                  parallel
                  items={children.map((child, idx) => (
                    <div key={child.id} className={css.parallelLaneCard}>
                      <div className={css.parallelLaneCaption}>
                        <IconBranchOutlineRegular size={10} />
                        <span>{t('timelineParallelBranch', { index: idx + 1 })}</span>
                      </div>
                      {renderNode(child, depth + 1, true, true)}
                    </div>
                  ))}
                />
              )
            : (
                <TreeLevel
                  visible={visible}
                  items={children.map(child => renderNode(child, depth + 1, child === children[children.length - 1], false))}
                />
              )
        )
      : null

    if (inParallelLane) {
      return (
        <div key={node.id} className={css.parallelLaneContent}>
          {body}
          {renderedChildren}
        </div>
      )
    }

    return (
      <div
        key={node.id}
        className={clsx(
          depth === 0
            ? css.treeTopGroup
            : css.treeChild,
          depth > 0 && last && css.treeChildLast,
        )}
      >
        {body}
        {renderedChildren}
      </div>
    )
  }

  const roots = childrenOf.get('') ?? []

  return (
    <div className={css.graphView}>
      {roots.length === 0
        ? (
            <div className={headerCss.centerState}>
              <EmptyState title={t('timelineFilterEmpty')} />
            </div>
          )
        : (
            <div
              ref={bodyRef}
              className={css.treeView}
              role="tree"
              aria-label={t('timelineTasksSection')}
              onKeyDown={onTreeKeyDown}
            >
              {roots.map(root => renderNode(root, 0, root === roots[roots.length - 1], false))}
            </div>
          )}
    </div>
  )
}
