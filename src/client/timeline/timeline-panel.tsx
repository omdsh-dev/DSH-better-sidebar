import type { ReactNode } from 'react'
import type { Context } from '../../shared/context-types.ts'
import type { TimelineFoldLevel } from '../../shared/prefs-shared.ts'
import type { SidebarStore } from '../shell/state.ts'
import type { TimelineFoldNode, TimelineStatusFilter } from './graph-model.ts'
import type { TimelineAnnotationTarget, TimelineTask, TimelineTree } from './model.ts'
import type { TimelineDetailTarget, TimelineViewStore } from './view-store.ts'
import {
  IconChevronDownOutlineRegular,
  IconChevronLeftOutlineRegular,
  IconChevronRightOutlineRegular,
  IconChevronsUpDownOutlineRegular,
  IconChevronUpOutlineRegular,
  IconDownloadOutlineRegular,
  IconEllipsisOutlineRegular,
  IconPauseOutlineRegular,
  IconPlayOutlineRegular,
  IconPlusOutlineRegular,
  IconQuestionOutlineRegular,
  IconTrashOutlineRegular,
  StateDot,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
/**
 * Main Timeline replacement page (`v7` — Unified Hierarchy & Sidebar UI Kit):
 * - Flush 36px underline-tab Header (`任务` / `时间脉络`), multi-plan switcher
 *   (only when >1 plan), whole-plan Play/Pause, and overflow menu
 * - Calm 3-line Plan Summary on `bg-layer-1`: Title + `StatusBadge` + tabular %,
 *   ONE continuous 4px `SegmentedProgress` bar, and honest Active Work + ETA line
 * - Unified Sidebar `Chip` filter strip + compact fold-level `Menu` (`stage` / `leaf` / `none`)
 * - Single-line `待操作` notice only when latest report has `userActions`
 * - ONE unified task presentation (`TimelineTree`) supporting both serial elbows and
 *   native 2-column parallel swimlanes
 * - Bottom Discussions Drawer shown on `任务` tab (hidden on `时间脉络` where
 *   discussions are already inline)
 * - Hidden `<span className="dsh-timeline" data-timeline-dock-open={...} hidden />`
 *   for composer `TaskDock` synchronization
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { SIDEBAR_PREFS_DEFAULTS } from '../../shared/prefs-shared.ts'
import { isZh, t } from '../locales/index.ts'
import { timelineFoldLevelOf } from '../shell/prefs.ts'
import {
  ActionButton,
  Chip,
  EmptyState,
  IconButton,
  LoadingIndicator,
  Menu,
  Notice,
  SelectMenu,
  StatusBadge,
  Tabs,
} from '../ui/index.ts'
import { exportTree, requestControl } from './actions.ts'
import { buildChronicleModel } from './chronicle-model.ts'
import { buildTimelineGraphModel } from './graph-model.ts'
import {
  CONTROL_WAIT_MS,
  estimateTreeTiming,
  formatDuration,
  formatMinutes,
  formatProgress,
  latestControl,
  measureAll,
  MINUTE_MS,
  pendingControl,
  prioritiesOf,

} from './model.ts'
import { useMinuteClock, useTimelineSettings, useTimelineView } from './projection.ts'
import { SegmentedProgress, timelineDotState, timelineStatusBadgeTone, timelineStatusLabel } from './segmented-progress.tsx'
import { TimelineDetailWindow } from './timeline-detail-window.tsx'
import { TimelineDiscussionsDrawer } from './timeline-discussions-drawer.tsx'
import css from './timeline-header.module.css'
import { TimelineReports } from './timeline-reports.tsx'
import { TimelineTransferModal } from './timeline-transfer-modal.tsx'
import { TimelineTree as TimelineTreeView } from './timeline-tree.tsx'
import {
  sharedTimelineViewStore,
  targetDraftKey,

} from './view-store.ts'

export interface TimelinePanelProps {
  ctx: Context
  store?: SidebarStore
  sessionId: string
  /** Host projection view when mounted inside `sidebar.right.pane.tab`. */
  hostView?: unknown
  /** Host session running flag when supplied. */
  hostRunning?: boolean
  /** Whether the tab is currently visible to the user. */
  active?: boolean
  /** Whether the right sidebar is expanded AND this tab is visible (for TaskDock sync). */
  dockOpen?: boolean
  /** Injectable per-activation state store (defaults to sharedTimelineViewStore). */
  viewStore?: TimelineViewStore
}

export function TimelinePanel({
  ctx,
  store,
  sessionId,
  hostView,
  hostRunning,
  active = true,
  dockOpen = true,
  viewStore = sharedTimelineViewStore,
}: TimelinePanelProps): ReactNode {
  const { view, available } = useTimelineView(ctx, sessionId, hostView)
  const settings = useTimelineSettings(ctx)
  const now = useMinuteClock(active)

  const listSnapshot = useSyncExternalStore(
    useCallback((listener: () => void) => ctx.sessions.list.subscribe(listener), [ctx]),
    useCallback(() => ctx.sessions.list.getSnapshot(), [ctx]),
  )
  const running = hostRunning ?? (listSnapshot.byId[sessionId]?.running === true)

  const prefs = useSyncExternalStore(
    useCallback((listener: () => void) => store?.subscribe(listener) ?? (() => {}), [store]),
    useCallback(() => store?.getSnapshot().prefs ?? SIDEBAR_PREFS_DEFAULTS, [store]),
  )

  const sessionState = useSyncExternalStore(
    useCallback((listener: () => void) => viewStore.subscribe(listener), [viewStore]),
    useCallback(() => viewStore.get(sessionId), [viewStore, sessionId]),
  )

  const updateState = useCallback(
    (patch: Parameters<TimelineViewStore['update']>[1]): void => {
      viewStore.update(sessionId, patch)
    },
    [viewStore, sessionId],
  )

  const [detailStack, setDetailStack] = useState<readonly TimelineDetailTarget[]>([])
  const [statusFilter, setStatusFilter] = useState<TimelineStatusFilter>('all')
  const [transferMode, setTransferMode] = useState<'import' | 'remove' | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<TimelineTree | undefined>()
  const [menuOpen, setMenuOpen] = useState(false)
  const [foldMenuOpen, setFoldMenuOpen] = useState(false)
  const [bannerMessage, setBannerMessage] = useState<string | null>(null)
  const [controlBusy, setControlBusy] = useState(false)
  const controlSendingRef = useRef(false)

  useEffect(() => {
    setDetailStack([])
    setStatusFilter('all')
    setTransferMode(null)
    setDeleteTarget(undefined)
    setBannerMessage(null)
  }, [sessionId])

  const foldLevel: TimelineFoldLevel = sessionState.foldLevelOverride ?? timelineFoldLevelOf(prefs)

  const trees = view?.trees ?? []
  const resolvedTreeId = sessionState.selectedTreeId ?? view?.activeTreeId ?? trees[0]?.id ?? null
  const tree = trees.find(item => item.id === resolvedTreeId)
  const missingSelectedTree = sessionState.selectedTreeId !== null && tree === undefined
  const treeIndex = tree === undefined
    ? -1
    : trees.findIndex(item => item.id === tree.id)
  const prevTree = treeIndex > 0
    ? trees[treeIndex - 1]
    : undefined
  const nextTree = treeIndex >= 0 && treeIndex < trees.length - 1
    ? trees[treeIndex + 1]
    : undefined

  const measures = useMemo(
    () => measureAll(tree?.tasks ?? [], settings.segmentedProgress),
    [tree, settings.segmentedProgress],
  )
  const priorities = useMemo(() => prioritiesOf(tree?.tasks ?? []), [tree])
  const overall = measures.get(null)
  const parents = useMemo(
    () => new Set(tree?.tasks.filter(task => task.status !== 'retired' && task.parent !== null).map(task => task.parent!)),
    [tree],
  )
  const activeTasks = useMemo(
    () => tree?.tasks.filter(task => task.status !== 'retired') ?? [],
    [tree],
  )
  const leaves = useMemo(
    () => activeTasks.filter(task => !parents.has(task.id)),
    [activeTasks, parents],
  )
  const doneLeafCount = leaves.filter(task => task.status === 'done').length
  const unfinishedLeafCount = leaves.length - doneLeafCount
  const activeLeafCount = leaves.filter(task => task.status === 'active').length
  const blockedLeafCount = leaves.filter(task => task.status === 'blocked' || task.status === 'paused').length

  const timing = useMemo(
    () => (tree === undefined
      ? undefined
      : estimateTreeTiming(tree, overall, running, now, view?.reports ?? [])),
    [
      tree,
      overall,
      running,
      now,
      view?.reports,
    ],
  )

  const graphNodes = useMemo(() => {
    if (tree === undefined)
      return []
    return buildTimelineGraphModel({
      tree,
      measures,
      priorities,
      annotations: view?.annotations ?? [],
      foldLevel,
      statusFilter,
      foldedIds: sessionState.foldedTaskIds,
      expandedGroups: sessionState.expandedFoldGroups,
      collapsedIds: sessionState.collapsedTaskIds,
      toggledStageIds: sessionState.toggledStageIds,
    })
  }, [
    tree,
    measures,
    priorities,
    view?.annotations,
    foldLevel,
    statusFilter,
    sessionState.foldedTaskIds,
    sessionState.expandedFoldGroups,
    sessionState.collapsedTaskIds,
    sessionState.toggledStageIds,
  ])

  const chronicleCount = useMemo(() => {
    if (view === null)
      return 0
    return buildChronicleModel({
      view,
      filter: 'all',
      reportLevelFilter: 'all',
      showNoActivity: false,
    }).counts.all
  }, [view])

  const latestReport = useMemo(
    () => (view?.reports ?? [])
      .filter(report => report.source !== 'no-activity')
      .sort((a, b) => b.end - a.end)[0],
    [view?.reports],
  )

  const selectedKey = detailStack.length > 0
    ? targetDraftKey(detailStack[detailStack.length - 1]!)
    : undefined

  const openDetail = useCallback((target: TimelineDetailTarget): void => {
    setDetailStack([target])
  }, [])

  const pushDetail = useCallback((target: TimelineDetailTarget): void => {
    setDetailStack(prev => [...prev, target])
  }, [])

  const handleQuickComment = useCallback((target: TimelineDetailTarget): void => {
    viewStore.updateDraft(sessionId, targetDraftKey(target), { open: true })
    setDetailStack([target])
  }, [viewStore, sessionId])

  const handleQuickControl = useCallback(async (targetTask: TimelineTask, action: 'pause' | 'resume'): Promise<void> => {
    if (tree === undefined || controlSendingRef.current)
      return
    controlSendingRef.current = true
    setControlBusy(true)
    setBannerMessage(null)
    try {
      await requestControl(ctx, sessionId, { action, tree, task: targetTask })
    }
    catch {
      setBannerMessage(t('timelineControlFailed'))
    }
    finally {
      controlSendingRef.current = false
      setControlBusy(false)
    }
  }, [ctx, sessionId, tree])

  const toggleCollapseTask = useCallback((taskId: string, isAutoFoldedDoneStage = false): void => {
    if (isAutoFoldedDoneStage && foldLevel === 'stage') {
      const next = new Set(sessionState.toggledStageIds)
      if (!next.delete(taskId))
        next.add(taskId)
      updateState({ toggledStageIds: next })
      return
    }
    const next = new Set(sessionState.collapsedTaskIds)
    if (!next.delete(taskId))
      next.add(taskId)
    updateState({ collapsedTaskIds: next })
  }, [
    foldLevel,
    sessionState.collapsedTaskIds,
    sessionState.toggledStageIds,
    updateState,
  ])

  const collapseAllTasks = useCallback((): void => {
    updateState({
      collapsedTaskIds: new Set(parents),
      toggledStageIds: new Set(),
    })
  }, [parents, updateState])

  const expandAllTasks = useCallback((): void => {
    updateState({
      collapsedTaskIds: new Set(),
      toggledStageIds: new Set(parents),
    })
  }, [parents, updateState])

  const expandFoldGroup = useCallback((group: TimelineFoldNode): void => {
    const nextExpanded = new Set(sessionState.expandedFoldGroups)
    nextExpanded.add(group.id)
    const nextFolded = new Set(sessionState.foldedTaskIds)
    for (const id of group.memberIds) nextFolded.delete(id)
    updateState({ expandedFoldGroups: nextExpanded, foldedTaskIds: nextFolded })
  }, [sessionState.expandedFoldGroups, sessionState.foldedTaskIds, updateState])

  const changeFoldLevel = useCallback((next: TimelineFoldLevel): void => {
    updateState({
      foldLevelOverride: next,
      collapsedTaskIds: new Set(),
      expandedFoldGroups: new Set(),
      foldedTaskIds: new Set(),
      toggledStageIds: new Set(),
    })
  }, [updateState])

  const handleDrawerJump = useCallback((target: TimelineAnnotationTarget): void => {
    if (target.kind === 'report') {
      updateState({ section: 'reports' })
      openDetail({ kind: 'report', report: target.report })
      return
    }
    updateState({ section: 'tasks', selectedTreeId: target.tree })
    openDetail(target)
  }, [openDetail, updateState])

  const wholePlanControl = useMemo(() => {
    if (tree === undefined || view === null)
      return undefined
    const status = overall?.status ?? 'pending'
    const target = { kind: 'tree' as const, tree: tree.id }
    const receipt = pendingControl(view.annotations, target, view.trees, now)
      ?? latestControl(view.annotations, target)
    const control = receipt?.control
    const unconfirmed = control?.outcome === null
    const waiting = receipt !== undefined && unconfirmed && now - receipt.createdAt < CONTROL_WAIT_MS
    const retry = unconfirmed || control?.outcome?.status === 'answered'
    const available = status !== 'done' && status !== 'retired' && activeTasks.length > 0
    const action: 'pause' | 'resume' = retry
      ? control.action
      : status === 'active'
        ? 'pause'
        : 'resume'
    return {
      status,
      waiting,
      retry,
      available,
      action,
      delivery: control?.delivery,
    }
  }, [
    tree,
    view,
    overall?.status,
    now,
    activeTasks.length,
  ])

  const triggerPlanControl = async (): Promise<void> => {
    if (tree === undefined || wholePlanControl === undefined || controlSendingRef.current)
      return
    controlSendingRef.current = true
    setControlBusy(true)
    setBannerMessage(null)
    try {
      await requestControl(ctx, sessionId, { action: wholePlanControl.action, tree })
    }
    catch {
      setBannerMessage(t('timelineControlFailed'))
    }
    finally {
      controlSendingRef.current = false
      setControlBusy(false)
    }
  }

  const formatCompactDuration = (ms: number): string => {
    if (ms < MINUTE_MS)
      return formatDuration(ms)
    return formatMinutes(Math.max(1, Math.round(ms / MINUTE_MS)))
  }

  const remainingText = timing?.remainingMs == null
    ? t('timelineUnknown')
    : `≈${formatCompactDuration(timing.remainingMs)}`

  const useActiveDisplay = timing?.activeWorkMs !== null
    && timing?.activeWorkMs !== undefined
    && timing.activeWorkMs > 0
    && timing.elapsedMs > timing.activeWorkMs * 3

  const estimatedEndClock = (() => {
    if (timing?.estimatedEndAt == null)
      return null
    const endDate = new Date(timing.estimatedEndAt)
    const nowDate = new Date(now)
    const locale = isZh()
      ? 'zh-CN'
      : 'en'
    if (endDate.toDateString() === nowDate.toDateString()) {
      return endDate.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false })
    }
    return endDate.toLocaleString(locale, {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  })()

  const timingTooltipText = (() => {
    if (timing === undefined)
      return ''
    const lines: string[] = []
    if (timing.activeWorkMs !== null && timing.activeWorkMs > 0) {
      lines.push(`${t('timelineCoveredWork')}: ${formatDuration(timing.activeWorkMs)}`)
    }
    lines.push(`${t('timelineCalendarSpan')}: ${formatMinutes(Math.floor(timing.elapsedMs / MINUTE_MS))}`)
    if (timing.showEstimate) {
      lines.push(`${t('timelineEstimateCalculated')}: ${remainingText}`)
      lines.push(timing.working
        ? t('timelineEstimateHint')
        : t('timelineEstimateIdleHint'))
    }
    return lines.join('\n')
  })()

  const foldShortLabel = foldLevel === 'stage'
    ? t('timelineFoldLevelStageShort')
    : foldLevel === 'leaf'
      ? t('timelineFoldLevelLeafShort')
      : t('timelineFoldLevelNoneShort')

  const latestAction = latestReport?.summary.userActions[0]
  const planStatus = overall?.status ?? 'pending'

  return (
    <div
      className={css.panel}
      data-sidebar-surface="timeline"
      data-better-timeline-panel=""
      data-timeline-v7="unified-ui-kit"
    >
      {/* Syncs composer TaskDock toggle icon with this panel's open state without importing official CSS. */}
      <span
        className="dsh-timeline"
        data-timeline-dock-open={dockOpen ? 'true' : 'false'}
        hidden
        aria-hidden="true"
      />

      <header className={css.header}>
        <Tabs
          variant="underline"
          ariaLabel={t('timelineTitle')}
          value={sessionState.section}
          className={css.headerTabs}
          onChange={(value) => { updateState({ section: value as 'tasks' | 'reports' }) }}
          options={[
            {
              value: 'tasks',
              label: t('timelineTasksSection'),
            },
            {
              value: 'reports',
              label: chronicleCount > 0
                ? `${t('timelineSectionChronicle')} ${chronicleCount}`
                : t('timelineSectionChronicle'),
            },
          ]}
        />

        <div className={css.headerRight}>
          {trees.length > 1 && (
            <div className={css.planPager}>
              <IconButton
                size="sm"
                icon={<IconChevronLeftOutlineRegular size={14} />}
                label={t('timelinePreviousTree')}
                title={t('timelinePreviousTree')}
                disabled={prevTree === undefined}
                onClick={() => {
                  if (prevTree !== undefined)
                    updateState({ selectedTreeId: prevTree.id })
                }}
              />
              <SelectMenu
                value={tree?.id ?? ''}
                ariaLabel={t('timelineTreeChoice')}
                className={css.planSelect}
                options={trees.map(item => ({ value: item.id, label: item.title }))}
                onChange={(nextId) => { updateState({ selectedTreeId: nextId }) }}
              />
              <IconButton
                size="sm"
                icon={<IconChevronRightOutlineRegular size={14} />}
                label={t('timelineNextTree')}
                title={t('timelineNextTree')}
                disabled={nextTree === undefined}
                onClick={() => {
                  if (nextTree !== undefined)
                    updateState({ selectedTreeId: nextTree.id })
                }}
              />
            </div>
          )}
          {wholePlanControl?.available && (
            <Tooltip
              label={wholePlanControl.waiting
                ? t(wholePlanControl.delivery === 'unknown'
                    ? 'timelineControlDeliveryUnknown'
                    : 'timelineControlWaitingHint')
                : wholePlanControl.retry
                  ? t('timelineControlUnconfirmedHint')
                  : t(wholePlanControl.action === 'pause'
                      ? 'timelinePausePlan'
                      : 'timelineResumePlan')}
              side="top"
              portal
            >
              <IconButton
                size="sm"
                disabled={controlBusy || wholePlanControl.waiting}
                label={t(wholePlanControl.action === 'pause'
                  ? 'timelinePausePlan'
                  : 'timelineResumePlan')}
                icon={wholePlanControl.action === 'pause'
                  ? <IconPauseOutlineRegular size={14} />
                  : <IconPlayOutlineRegular size={14} />}
                onClick={() => { void triggerPlanControl() }}
              />
            </Tooltip>
          )}
          <Menu
            open={menuOpen}
            onClose={() => { setMenuOpen(false) }}
            align="end"
            portal
            compact
            autoFocus
            anchor={(
              <IconButton
                size="sm"
                icon={<IconEllipsisOutlineRegular size={14} />}
                label={t('timelineTreeActions')}
                title={t('timelineTreeActions')}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => { setMenuOpen(open => !open) }}
              />
            )}
            items={[
              ...(tree === undefined
                ? []
                : [
                    {
                      id: 'plan-detail',
                      label: t('timelinePlanDetails'),
                      icon: <IconQuestionOutlineRegular size={14} />,
                    },
                  ]),
              ...(tree !== undefined && parents.size > 0
                ? [
                    {
                      id: 'expand-all',
                      label: t('tasksTreeExpandAll'),
                      icon: <IconChevronDownOutlineRegular size={14} />,
                    },
                    {
                      id: 'collapse-all',
                      label: t('tasksTreeCollapseAll'),
                      icon: <IconChevronUpOutlineRegular size={14} />,
                    },
                  ]
                : []),
              {
                id: 'import',
                label: t('timelineImportTree'),
                icon: <IconPlusOutlineRegular size={14} />,
                disabled: running,
              },
              ...(tree === undefined
                ? []
                : [
                    {
                      id: 'export',
                      label: t('timelineExportTree'),
                      icon: <IconDownloadOutlineRegular size={14} />,
                    },
                    {
                      id: 'delete',
                      label: t('timelineDeleteTree'),
                      icon: <IconTrashOutlineRegular size={14} />,
                      danger: true,
                      disabled: running,
                    },
                  ]),
            ]}
            onSelect={(id) => {
              setMenuOpen(false)
              setBannerMessage(null)
              if (id === 'plan-detail' && tree !== undefined) {
                openDetail({ kind: 'tree', tree: tree.id })
              }
              else if (id === 'expand-all') {
                expandAllTasks()
              }
              else if (id === 'collapse-all') {
                collapseAllTasks()
              }
              else if (id === 'import') {
                setTransferMode('import')
              }
              else if (id === 'export' && tree !== undefined && view !== null) {
                try {
                  exportTree(tree, view.annotations, sessionId)
                }
                catch (err: unknown) {
                  setBannerMessage(err instanceof Error
                    ? err.message
                    : t('timelineTransferFailed'))
                }
              }
              else if (id === 'delete' && tree !== undefined) {
                setDeleteTarget(tree)
                setTransferMode('remove')
              }
            }}
          />
        </div>
      </header>

      {bannerMessage !== null && (
        <Notice kind="error" tone="inline" className={css.bannerNotice}>
          {bannerMessage}
        </Notice>
      )}

      {view === null
        ? (
            <div className={css.centerState}>
              {available
                ? <LoadingIndicator label={t('loading')} inline />
                : <EmptyState title={t('timelinePluginUnavailable')} description={t('timelinePluginUnavailableDesc')} />}
            </div>
          )
        : sessionState.section === 'tasks'
          ? (
              <>
                {tree === undefined
                  ? (
                      <div className={css.centerState}>
                        {missingSelectedTree
                          ? (
                              <EmptyState
                                title={t('timelineTreeUnavailable')}
                                actions={view.activeTreeId !== null
                                  ? (
                                      <ActionButton variant="outline" size="sm" onClick={() => { updateState({ selectedTreeId: null }) }}>
                                        {t('timelineOpenActiveTree')}
                                      </ActionButton>
                                    )
                                  : undefined}
                              />
                            )
                          : (
                              <EmptyState
                                title={t('timelineEmptyTasks')}
                                description={t('timelinePlanHint')}
                                actions={(
                                  <ActionButton
                                    variant="outline"
                                    size="sm"
                                    disabled={running}
                                    title={running
                                      ? t('timelineIdleRequired')
                                      : undefined}
                                    onClick={() => { setTransferMode('import') }}
                                  >
                                    {t('timelineImportTree')}
                                  </ActionButton>
                                )}
                              />
                            )}
                      </div>
                    )
                  : (
                      <>
                        <div className={css.overviewStrip} data-status={planStatus}>
                          <div className={css.overviewTop}>
                            <button
                              type="button"
                              className={css.overviewTitleBtn}
                              onClick={() => { openDetail({ kind: 'tree', tree: tree.id }) }}
                            >
                              <span className={css.overviewTitle} title={tree.title}>{tree.title}</span>
                            </button>
                            <StatusBadge
                              tone={timelineStatusBadgeTone(planStatus)}
                              surface="soft"
                              leading={<StateDot state={timelineDotState(planStatus)} size={5} />}
                            >
                              {timelineStatusLabel(planStatus)}
                            </StatusBadge>
                            <span className={css.overviewPercent}>
                              {formatProgress(overall?.progress ?? 0, settings.progressDecimals)}
                              %
                            </span>
                          </div>

                          <SegmentedProgress
                            value={overall?.progress ?? 0}
                            status={planStatus}
                            label={t('timelineProgress')}
                            decimals={settings.progressDecimals}
                            parts={settings.segmentedProgress ? overall?.parts : undefined}
                            size="sm"
                          />

                          <div className={css.overviewTimeRow}>
                            <span className={css.overviewStat}>
                              {doneLeafCount}
                              /
                              {leaves.length}
                              {' '}
                              {t('timelineLeafTasks')}
                            </span>
                            {timing !== undefined && (
                              <span className={css.overviewStatRight}>
                                {planStatus === 'done'
                                  ? t('timelineTotalElapsed', {
                                      duration: useActiveDisplay && timing.activeWorkMs !== null
                                        ? formatCompactDuration(timing.activeWorkMs)
                                        : formatMinutes(Math.floor(timing.elapsedMs / MINUTE_MS)),
                                    })
                                  : useActiveDisplay && timing.activeWorkMs !== null
                                    ? t('timelineActiveWorkDuration', {
                                        duration: formatCompactDuration(timing.activeWorkMs),
                                      })
                                    : `${t('timelineElapsed')}: ${formatMinutes(Math.floor(timing.elapsedMs / MINUTE_MS))}`}
                                {timing.showEstimate && (
                                  <>
                                    {' · '}
                                    <span className={timing.working ? css.overviewEtaLive : css.overviewEtaMuted}>
                                      {t('timelineRemaining')}
                                      :
                                      {remainingText}
                                      {estimatedEndClock !== null && (
                                        <>
                                          {' '}
                                          (
                                          {t('timelineEstimatedFinishAt', { time: estimatedEndClock })}
                                          )
                                        </>
                                      )}
                                    </span>
                                    <Tooltip label={timingTooltipText} side="top" maxWidth={320} portal openOnClick>
                                      <IconButton
                                        size="xs"
                                        label={t('timelineEstimateHelp')}
                                        title=""
                                        icon={<IconQuestionOutlineRegular size={12} />}
                                        onClick={() => {}}
                                      />
                                    </Tooltip>
                                  </>
                                )}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className={css.taskToolbar}>
                          <div className={css.filterChips} role="group" aria-label={t('timelineTasksSection')}>
                            <Chip
                              active={statusFilter === 'all'}
                              count={leaves.length}
                              onClick={() => { setStatusFilter('all') }}
                            >
                              {t('timelineFilterAll')}
                            </Chip>
                            {unfinishedLeafCount > 0 && unfinishedLeafCount < leaves.length && (
                              <Chip
                                active={statusFilter === 'unfinished'}
                                count={unfinishedLeafCount}
                                onClick={() => { setStatusFilter('unfinished') }}
                              >
                                {t('timelineFilterUnfinished')}
                              </Chip>
                            )}
                            {activeLeafCount > 0 && (
                              <Chip
                                active={statusFilter === 'active'}
                                count={activeLeafCount}
                                onClick={() => { setStatusFilter('active') }}
                              >
                                {t('timelineFilterActive')}
                              </Chip>
                            )}
                            {blockedLeafCount > 0 && (
                              <Chip
                                active={statusFilter === 'blocked'}
                                count={blockedLeafCount}
                                onClick={() => { setStatusFilter('blocked') }}
                              >
                                {t('timelineFilterBlocked')}
                              </Chip>
                            )}
                          </div>

                          {statusFilter === 'all' && doneLeafCount > 0 && (
                            <div className={css.taskToolbarControls} data-fold-controls>
                              <Menu
                                open={foldMenuOpen}
                                onClose={() => { setFoldMenuOpen(false) }}
                                align="end"
                                portal
                                compact
                                autoFocus
                                selectedId={foldLevel}
                                anchor={(
                                  <ActionButton
                                    variant="ghost"
                                    size="sm"
                                    className={css.foldTriggerBtn}
                                    aria-haspopup="menu"
                                    aria-expanded={foldMenuOpen}
                                    title={t('settingsTimelineFoldLevelTitle')}
                                    onClick={() => { setFoldMenuOpen(open => !open) }}
                                  >
                                    <span>{foldShortLabel}</span>
                                    <IconChevronsUpDownOutlineRegular size={11} />
                                  </ActionButton>
                                )}
                                items={[
                                  {
                                    id: 'stage',
                                    label: t('settingsTimelineFoldStage'),
                                  },
                                  {
                                    id: 'leaf',
                                    label: t('settingsTimelineFoldLeaf'),
                                  },
                                  {
                                    id: 'none',
                                    label: t('settingsTimelineFoldNone'),
                                  },
                                ]}
                                onSelect={(id) => {
                                  setFoldMenuOpen(false)
                                  if (id === 'stage' || id === 'leaf' || id === 'none') {
                                    changeFoldLevel(id)
                                  }
                                }}
                              />
                            </div>
                          )}
                        </div>

                        {latestReport !== undefined && latestAction !== undefined && statusFilter === 'all' && (
                          <button
                            type="button"
                            className={css.actionStrip}
                            data-timeline-spotlight=""
                            onClick={() => { openDetail({ kind: 'report', report: latestReport.id }) }}
                          >
                            <StatusBadge tone="warn" surface="soft">{t('timelineSpotlightAction')}</StatusBadge>
                            <span className={css.actionStripText} title={latestAction}>{latestAction}</span>
                            <IconChevronRightOutlineRegular size={12} className={css.actionStripChev} />
                          </button>
                        )}

                        <TimelineTreeView
                          visible={active}
                          treeId={tree.id}
                          nodes={graphNodes}
                          decimals={settings.progressDecimals}
                          selectedKey={selectedKey}
                          autoFoldStages={foldLevel === 'stage'}
                          onSelectTarget={openDetail}
                          onQuickComment={handleQuickComment}
                          onQuickControl={(task, action) => { void handleQuickControl(task, action) }}
                          onToggleCollapse={toggleCollapseTask}
                          onExpandGroup={expandFoldGroup}
                        />
                      </>
                    )}
              </>
            )
          : (
              <TimelineReports
                view={view}
                settings={settings}
                now={now}
                chronicleFilter={sessionState.chronicleFilter}
                levelFilter={sessionState.reportLevelFilter}
                showNoActivity={sessionState.showNoActivity}
                onChronicleFilterChange={(filter) => { updateState({ chronicleFilter: filter }) }}
                onLevelFilterChange={(filter) => { updateState({ reportLevelFilter: filter }) }}
                onShowNoActivityChange={(show) => { updateState({ showNoActivity: show }) }}
                onSelectReport={(reportId) => { openDetail({ kind: 'report', report: reportId }) }}
                onSelectTask={(targetTreeId, targetTaskId) => {
                  updateState({ section: 'tasks', selectedTreeId: targetTreeId })
                  openDetail({ kind: 'task', tree: targetTreeId, task: targetTaskId })
                }}
                onSelectTarget={handleDrawerJump}
              />
            )}

      {view !== null && sessionState.section === 'tasks' && (
        <TimelineDiscussionsDrawer
          view={view}
          open={sessionState.discussionsOpen}
          onToggleOpen={(open) => { updateState({ discussionsOpen: open }) }}
          onSelectTarget={handleDrawerJump}
        />
      )}

      {view !== null && detailStack.length > 0 && (
        <TimelineDetailWindow
          ctx={ctx}
          sessionId={sessionId}
          view={view}
          stack={detailStack}
          decimals={settings.progressDecimals}
          now={now}
          running={running}
          drafts={sessionState.drafts}
          onClose={() => { setDetailStack([]) }}
          onBack={() => { setDetailStack(prev => prev.slice(0, -1)) }}
          onPush={pushDetail}
          onUpdateDraft={(key, patch) => { viewStore.updateDraft(sessionId, key, patch) }}
          onExportTree={(targetTree) => {
            try {
              exportTree(targetTree, view.annotations, sessionId)
            }
            catch (err: unknown) {
              setBannerMessage(err instanceof Error
                ? err.message
                : t('timelineTransferFailed'))
            }
          }}
          onDeleteTree={(targetTree) => {
            setDeleteTarget(targetTree)
            setTransferMode('remove')
          }}
        />
      )}

      {view !== null && (
        <TimelineTransferModal
          ctx={ctx}
          sessionId={sessionId}
          mode={transferMode}
          tree={deleteTarget ?? tree}
          view={view}
          running={running}
          decimals={settings.progressDecimals}
          onClose={() => {
            setTransferMode(null)
            setDeleteTarget(undefined)
          }}
          onImported={(treeId, warning) => {
            updateState({ section: 'tasks', selectedTreeId: treeId })
            setBannerMessage(warning
              ? t('timelineTreeNotifyUnknown')
              : null)
          }}
          onRemoved={(treeId, warning) => {
            viewStore.forgetTree(sessionId, treeId)
            setDetailStack([])
            setBannerMessage(warning
              ? t('timelineTreeNotifyUnknown')
              : null)
          }}
        />
      )}
    </div>
  )
}
