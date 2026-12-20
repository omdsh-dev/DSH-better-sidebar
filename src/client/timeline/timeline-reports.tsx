import type { ReactNode } from 'react'
import type { ChronicleDiscussionEntry, ChronicleEntry, ChronicleFilter, ChronicleMilestoneEntry, ChronicleReportEntry } from './chronicle-model.ts'
import type { TimelineAnnotationTarget, TimelineReport, TimelineReportBranch, TimelineSettings, TimelineView } from './model.ts'
import {
  IconCheckOutlineRegular,
  IconChevronDownOutlineRegular,
  IconChevronRightOutlineRegular,
  IconListPenOutlineRegular,
  StateDot,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import clsx from 'clsx'
/**
 * Structured 2-Column Chronological Stream (`时间脉络` — `v6`):
 *
 * - Day section dividers (`12月2日 周三 ────────`)
 * - Fixed 44px left time gutter (`20:40` / `58s`) + crisp 1px border-l2 spine
 *   with type-differentiated markers (filled dot = Report, square = Milestone, ring = Discussion)
 * - Three visually distinct single-layer surfaces (zero boxes inside boxes):
 *   1. Report Card (`bg-layer-1` + `1px border-l2`): header with cadence badge (`4h`/`1h`/`15m`)
 *      + tool count, clean summary body, and an always-inspectable Rollup Hierarchy footer
 *      (`查看下级汇总: 1h · 15m`) so the 4h → 1h → 15m hierarchy is visible & navigable on demand
 *   2. Task Milestone Block (`bg-base` + `1px border-l1`): leaf-only progress list with
 *      interactive `展开其余 N 项` toggle
 *   3. Discussion Card (`bg-base` + `1px border-l1` + left quote bar): target + status + Q&A preview
 */
import { Fragment, useMemo, useState } from 'react'
import { isZh, t } from '../locales/index.ts'
import { ActionButton, Chip, EmptyState, Notice, StatusBadge } from '../ui/index.ts'
import {
  buildChronicleModel,

} from './chronicle-model.ts'
import {
  annotationStatusMeta,
  formatDateTimeRange,
  formatDuration,
  formatPeriod,
  reportEffectiveWindow,
  reportPeriods,
  savedPeriod,

} from './model.ts'
import { tagToneToStatusTone, timelineDotState, timelineStatusLabel } from './segmented-progress.tsx'
import headerCss from './timeline-header.module.css'
import css from './timeline-reports.module.css'
import treeCss from './timeline-tree.module.css'

export interface TimelineReportsProps {
  view: TimelineView
  settings: TimelineSettings
  now: number
  chronicleFilter: ChronicleFilter
  levelFilter: 'all' | number
  showNoActivity: boolean
  onChronicleFilterChange: (filter: ChronicleFilter) => void
  onLevelFilterChange: (filter: 'all' | number) => void
  onShowNoActivityChange: (show: boolean) => void
  onSelectReport: (reportId: string) => void
  onSelectTask: (treeId: string, taskId: string) => void
  onSelectTarget: (target: TimelineAnnotationTarget) => void
}

function formatDayGroup(ms: number, now: number): string {
  const locale = isZh()
    ? 'zh-CN'
    : 'en'
  const d = new Date(ms)
  const today = new Date(now)
  const yesterday = new Date(now - 86_400_000)
  if (d.toDateString() === today.toDateString())
    return t('timelineToday')
  if (d.toDateString() === yesterday.toDateString())
    return t('timelineYesterday')
  return d.toLocaleDateString(locale, { month: 'short', day: 'numeric', weekday: 'short' })
}

function formatClockShort(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function stripMarkdownPreview(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

function formatReportWorkShort(report: TimelineReport): string {
  if (report.workMs !== undefined && report.workMs > 0) {
    return formatDuration(report.workMs)
  }
  const win = reportEffectiveWindow(report)
  const spanMs = Math.max(0, win.end - win.start)
  return spanMs < 1000
    ? t('timelineUnderSecond')
    : formatDuration(spanMs)
}

function discussionTargetLabel(view: TimelineView, target: TimelineAnnotationTarget): string {
  if (target.kind === 'report')
    return t('timelineRollup')
  const tree = view.trees.find(item => item.id === target.tree)
  if (target.kind === 'tree')
    return tree?.title ?? t('timelinePlanTarget')
  const task = tree?.tasks.find(item => item.id === target.task)
  return task?.title ?? t('timelineKindTask')
}

function collectDescendantLabels(
  branches: readonly TimelineReportBranch[],
  levelSpans: readonly number[],
): string[] {
  const seen = new Set<number>()
  const walk = (list: readonly TimelineReportBranch[]): void => {
    for (const branch of list) {
      seen.add(branch.report.level)
      walk(branch.children)
    }
  }
  walk(branches)
  return Array.from(seen)
    .sort((a, b) => b - a)
    .map(lvl => formatPeriod(levelSpans[lvl] ?? 60_000))
}

export function TimelineReports({
  view,
  settings,
  now,
  chronicleFilter,
  levelFilter,
  showNoActivity,
  onChronicleFilterChange,
  onLevelFilterChange,
  onShowNoActivityChange,
  onSelectReport,
  onSelectTask,
  onSelectTarget,
}: TimelineReportsProps): ReactNode {
  const [expandedRollups, setExpandedRollups] = useState<ReadonlySet<string>>(() => new Set())
  const [expandedMilestones, setExpandedMilestones] = useState<ReadonlySet<string>>(() => new Set())
  const configured = useMemo(() => reportPeriods(settings), [settings])

  const levelSpans = useMemo(() => {
    const maxLevel = view.reports.reduce((max, report) => Math.max(max, report.level + 1), configured.length)
    return Array.from({ length: maxLevel }, (_, level) => {
      const saved = view.reports.findLast(report => report.level === level)
      return configured[level] ?? (saved !== undefined
        ? savedPeriod(saved)
        : undefined) ?? 60_000
    })
  }, [view.reports, configured])

  const levelCounts = useMemo(() => {
    const counts = new Map<number, number>()
    for (const report of view.reports) {
      if (!showNoActivity && report.source === 'no-activity')
        continue
      counts.set(report.level, (counts.get(report.level) ?? 0) + 1)
    }
    return counts
  }, [view.reports, showNoActivity])

  const noActivityCount = useMemo(
    () => view.reports.filter(report => report.source === 'no-activity').length,
    [view.reports],
  )

  const chronicle = useMemo(
    () => buildChronicleModel({
      view,
      filter: chronicleFilter,
      reportLevelFilter: chronicleFilter === 'reports'
        ? levelFilter
        : 'all',
      showNoActivity,
    }),
    [
      view,
      chronicleFilter,
      levelFilter,
      showNoActivity,
    ],
  )

  const dayGroups = useMemo(() => {
    const groups: { key: string, label: string, entries: ChronicleEntry[] }[] = []
    for (const entry of chronicle.entries) {
      const key = new Date(entry.at).toDateString()
      const last = groups[groups.length - 1]
      if (last !== undefined && last.key === key) {
        last.entries.push(entry)
      }
      else {
        groups.push({
          key,
          label: formatDayGroup(entry.at, now),
          entries: [entry],
        })
      }
    }
    return groups
  }, [chronicle.entries, now])

  const toggleRollup = (reportId: string): void => {
    setExpandedRollups((prev) => {
      const next = new Set(prev)
      if (!next.delete(reportId))
        next.add(reportId)
      return next
    })
  }

  const toggleMilestone = (entryId: string): void => {
    setExpandedMilestones((prev) => {
      const next = new Set(prev)
      if (!next.delete(entryId))
        next.add(entryId)
      return next
    })
  }

  const renderChildBranch = (branch: TimelineReportBranch, depth = 0): ReactNode => {
    const { report, children } = branch
    const span = levelSpans[report.level] ?? savedPeriod(report) ?? (report.end - report.start)
    const win = reportEffectiveWindow(report)
    return (
      <div
        key={report.id}
        className={css.rollupChildItem}
        style={depth > 0
          ? { paddingInlineStart: 12 }
          : undefined}
      >
        <button
          type="button"
          className={css.rollupChildRow}
          data-report-id={report.id}
          data-level={report.level}
          onClick={() => { onSelectReport(report.id) }}
        >
          <span className={css.reportLevelBadge} data-level={Math.min(3, report.level)}>
            {formatPeriod(span)}
          </span>
          <time className={css.rollupChildClock} dateTime={new Date(win.end).toISOString()}>
            {formatClockShort(win.end)}
          </time>
          <span className={css.rollupChildCopy} title={report.summary.progress[0] ?? ''}>
            {report.summary.progress[0] ?? '—'}
          </span>
          <span className={css.flatMetaMuted}>{formatReportWorkShort(report)}</span>
          <IconChevronRightOutlineRegular size={11} className={css.compactChildChev} />
        </button>
        {children.length > 0 && (
          <div className={css.rollupNestedChildren}>
            {children.map(grandchild => renderChildBranch(grandchild, depth + 1))}
          </div>
        )}
      </div>
    )
  }

  const renderReportEntry = (entry: ChronicleReportEntry): ReactNode => {
    const { report, inspectableChildren, correlatedTasks, discussionCount, windowEnd } = entry
    const span = levelSpans[report.level] ?? savedPeriod(report) ?? (report.end - report.start)
    const hasAlerts = report.summary.userActions.length > 0
    const isExpanded = expandedRollups.has(report.id)
    const firstAction = report.summary.userActions[0]
    const firstUncertainty = report.summary.uncertainties[0]
    const childLevelLabels = inspectableChildren.length > 0
      ? collectDescendantLabels(inspectableChildren, levelSpans)
      : []

    return (
      <div className={css.chronicleRow} data-chronicle-id={entry.id} data-chronicle-kind="report">
        <div className={css.chronicleTimeCol}>
          <time
            className={css.chronicleClock}
            dateTime={new Date(windowEnd).toISOString()}
            title={formatDateTimeRange(report.start, report.end)}
          >
            {formatClockShort(windowEnd)}
          </time>
          <span className={css.chronicleSubTime}>{formatReportWorkShort(report)}</span>
        </div>

        <div className={css.chronicleSpineCol} aria-hidden="true">
          <span
            className={clsx(
              css.chronicleMarker,
              css.chronicleMarkerReport,
              hasAlerts && css.chronicleMarkerWarn,
              report.source === 'no-activity' && css.chronicleMarkerQuiet,
            )}
          />
          <span className={css.chronicleSpineLine} />
        </div>

        <article
          className={clsx(
            css.chronicleReportCard,
            report.source === 'no-activity' && css.flatEntryQuiet,
          )}
        >
          <div
            role="button"
            tabIndex={0}
            className={css.chronicleReportMain}
            data-report-id={report.id}
            data-level={report.level}
            onClick={() => { onSelectReport(report.id) }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onSelectReport(report.id)
              }
            }}
          >
            <div className={css.chronicleCardHeader}>
              <span className={css.reportLevelBadge} data-level={Math.min(3, report.level)}>
                {formatPeriod(span)}
              </span>
              <span className={css.chronicleCardKind}>{t('timelineChronicleReports')}</span>
              <span className={css.chronicleCardMeta}>
                {report.toolCount}
                {' '}
                {t('timelineToolCallsShort')}
                {discussionCount > 0
                  ? ` · ${discussionCount}`
                  : ''}
              </span>
              <IconChevronRightOutlineRegular size={12} className={css.compactChildChev} />
            </div>

            <div className={css.chronicleCardBody}>
              <ul className={css.flatBullets}>
                {report.summary.progress.slice(0, 2).map((line, index) => (
                  <li key={index} className={css.flatBulletItem}>{line}</li>
                ))}
              </ul>

              {firstAction !== undefined && (
                <div className={css.flatAlertLine} data-tone="warn">
                  <span className={css.flatAlertLabel}>
                    {t('timelineSpotlightAction')}
                    ：
                  </span>
                  <span className={css.flatAlertText}>{firstAction}</span>
                </div>
              )}
              {firstUncertainty !== undefined && firstAction === undefined && (
                <div className={css.flatAlertLine} data-tone="info">
                  <span className={css.flatAlertLabel}>
                    {t('timelineUncertainties')}
                    ：
                  </span>
                  <span className={css.flatAlertText}>{firstUncertainty}</span>
                </div>
              )}

              {correlatedTasks.length > 0 && (
                <div className={css.flatRelatedLine}>
                  {correlatedTasks.slice(0, 2).map((ev, idx) => (
                    <Fragment key={`${ev.treeId}:${ev.taskId}`}>
                      {idx > 0 && <span className={css.flatDotSep} aria-hidden="true">·</span>}
                      <button
                        type="button"
                        className={css.flatTaskLink}
                        title={ev.note
                          ? `${ev.taskTitle}: ${ev.note}`
                          : ev.taskTitle}
                        onClick={(event) => {
                          event.stopPropagation()
                          onSelectTask(ev.treeId, ev.taskId)
                        }}
                      >
                        <span className={css.flatTaskLinkName}>{ev.taskTitle}</span>
                        {ev.fromProgress !== null && ev.toProgress !== ev.fromProgress && (
                          <span className={css.flatTaskLinkDelta}>
                            {Math.round(ev.fromProgress * 100)}
                            →
                            {Math.round(ev.toProgress * 100)}
                            %
                          </span>
                        )}
                      </button>
                    </Fragment>
                  ))}
                  {correlatedTasks.length > 2 && (
                    <span className={css.flatMetaMuted}>
                      +
                      {correlatedTasks.length - 2}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {inspectableChildren.length > 0 && (
            <div className={css.chronicleRollupFooter}>
              <button
                type="button"
                className={css.rollupFooterToggle}
                aria-expanded={isExpanded}
                data-rollup-toggle={report.id}
                onClick={() => { toggleRollup(report.id) }}
              >
                {isExpanded
                  ? <IconChevronDownOutlineRegular size={11} />
                  : <IconChevronRightOutlineRegular size={11} />}
                <span>
                  {isExpanded
                    ? t('timelineCollapseChildReports')
                    : t('timelineInspectRollup', {
                        levels: childLevelLabels.join(' · '),
                      })}
                </span>
              </button>
              {isExpanded && (
                <div className={css.rollupFooterList}>
                  {inspectableChildren.map(child => renderChildBranch(child, 0))}
                </div>
              )}
            </div>
          )}
        </article>
      </div>
    )
  }

  const renderMilestoneEntry = (entry: ChronicleMilestoneEntry): ReactNode => {
    const allDone = entry.events.every(ev => ev.status === 'done')
    const anyBlocked = entry.events.some(ev => ev.status === 'blocked')
    const isExpanded = expandedMilestones.has(entry.id)
    const shownEvents = isExpanded
      ? entry.events
      : entry.events.slice(0, 3)
    const hiddenCount = entry.events.length - shownEvents.length

    return (
      <div className={css.chronicleRow} data-chronicle-id={entry.id} data-chronicle-kind="milestone">
        <div className={css.chronicleTimeCol}>
          <time className={css.chronicleClock} dateTime={new Date(entry.at).toISOString()}>
            {formatClockShort(entry.at)}
          </time>
        </div>

        <div className={css.chronicleSpineCol} aria-hidden="true">
          <span
            className={clsx(
              css.chronicleMarker,
              css.chronicleMarkerMilestone,
              allDone && css.chronicleMarkerDone,
              anyBlocked && css.chronicleMarkerWarn,
            )}
          />
          <span className={css.chronicleSpineLine} />
        </div>

        <section className={css.chronicleMilestoneCard}>
          <div className={css.chronicleCardHeader}>
            <span className={css.chronicleCardKind}>{t('timelineChronicleMilestones')}</span>
            <span className={css.chronicleCardMeta}>
              {t('timelineMilestoneBurst', { count: entry.events.length })}
            </span>
          </div>
          <div className={css.chronicleMilestoneBody}>
            {shownEvents.map(ev => (
              <button
                key={`${ev.treeId}:${ev.taskId}`}
                type="button"
                className={css.flatMilestoneRow}
                onClick={() => { onSelectTask(ev.treeId, ev.taskId) }}
              >
                <span className={treeCss.leafGlyph} data-status={ev.status} aria-hidden="true">
                  {ev.status === 'done'
                    ? <IconCheckOutlineRegular size={11} />
                    : <StateDot state={timelineDotState(ev.status)} size={5} />}
                </span>
                <span className={css.milestoneTaskTitle} title={ev.taskTitle}>{ev.taskTitle}</span>
                <span className={css.flatMetaMuted}>
                  {ev.fromProgress !== null && ev.fromProgress !== ev.toProgress
                    ? `${Math.round(ev.fromProgress * 100)}→${Math.round(ev.toProgress * 100)}%`
                    : timelineStatusLabel(ev.status)}
                </span>
              </button>
            ))}
            {entry.events.length > 3 && (
              <button
                type="button"
                className={css.milestoneExpandBtn}
                onClick={() => { toggleMilestone(entry.id) }}
              >
                {isExpanded
                  ? <IconChevronDownOutlineRegular size={11} />
                  : <IconChevronRightOutlineRegular size={11} />}
                <span>
                  {isExpanded
                    ? t('timelineCollapseMoreTasks')
                    : t('timelineExpandMoreTasks', { count: hiddenCount })}
                </span>
              </button>
            )}
          </div>
        </section>
      </div>
    )
  }

  const renderDiscussionEntry = (entry: ChronicleDiscussionEntry): ReactNode => {
    const { annotation } = entry
    const meta = annotationStatusMeta(annotation)
    const label = discussionTargetLabel(view, annotation.target)

    return (
      <div className={css.chronicleRow} data-chronicle-id={entry.id} data-chronicle-kind="discussion">
        <div className={css.chronicleTimeCol}>
          <time className={css.chronicleClock} dateTime={new Date(entry.at).toISOString()}>
            {formatClockShort(entry.at)}
          </time>
        </div>

        <div className={css.chronicleSpineCol} aria-hidden="true">
          <span className={clsx(css.chronicleMarker, css.chronicleMarkerDiscussion)} />
          <span className={css.chronicleSpineLine} />
        </div>

        <button
          type="button"
          className={css.chronicleDiscussionCard}
          onClick={() => { onSelectTarget(annotation.target) }}
        >
          <div className={css.chronicleCardHeader}>
            <IconListPenOutlineRegular size={11} className={css.chronicleDiscIcon} />
            <span className={css.chronicleCardKind}>{t('timelineChronicleDiscussions')}</span>
            <span className={css.chronicleDiscTarget} title={label}>{label}</span>
            <StatusBadge tone={tagToneToStatusTone(meta.tone)} surface="soft">
              {t(meta.labelKey)}
            </StatusBadge>
          </div>
          <div className={css.chronicleCardBody}>
            <div className={css.flatDiscussionText}>{stripMarkdownPreview(annotation.text)}</div>
            {annotation.reply !== null && (
              <div className={css.flatDiscussionReply}>
                {t('timelineAnnotationAgent')}
                ：
                {stripMarkdownPreview(annotation.reply.text)}
              </div>
            )}
          </div>
        </button>
      </div>
    )
  }

  return (
    <section className={css.reportsWrap} aria-label={t('timelineSectionChronicle')}>
      {!settings.reportsEnabled && (
        <Notice kind="hint" tone="inline" className={css.reportNotice}>
          {t('timelineReportsDisabled')}
        </Notice>
      )}
      {view.error !== null && (
        <Notice kind="error" tone="inline" className={css.reportNotice}>
          {t('timelineReportError', { error: view.error })}
        </Notice>
      )}

      <div className={css.reportToolbar}>
        <div className={headerCss.filterChips} role="group" aria-label={t('timelineSectionChronicle')}>
          <Chip
            active={chronicleFilter === 'all'}
            count={chronicle.counts.all}
            onClick={() => { onChronicleFilterChange('all') }}
          >
            {t('timelineChronicleAll')}
          </Chip>
          {chronicle.counts.reports > 0 && (
            <Chip
              active={chronicleFilter === 'reports'}
              count={chronicle.counts.reports}
              onClick={() => { onChronicleFilterChange('reports') }}
            >
              {t('timelineChronicleReports')}
            </Chip>
          )}
          {chronicle.counts.milestones > 0 && (
            <Chip
              active={chronicleFilter === 'milestones'}
              count={chronicle.counts.milestones}
              onClick={() => { onChronicleFilterChange('milestones') }}
            >
              {t('timelineChronicleMilestones')}
            </Chip>
          )}
          {chronicle.counts.discussions > 0 && (
            <Chip
              active={chronicleFilter === 'discussions'}
              count={chronicle.counts.discussions}
              onClick={() => { onChronicleFilterChange('discussions') }}
            >
              {t('timelineChronicleDiscussions')}
            </Chip>
          )}
        </div>
        {noActivityCount > 0 && (chronicleFilter === 'all' || chronicleFilter === 'reports') && (
          <ActionButton
            variant="ghost"
            size="sm"
            aria-pressed={showNoActivity}
            onClick={() => { onShowNoActivityChange(!showNoActivity) }}
          >
            {t(showNoActivity ? 'timelineHideNoActivity' : 'timelineShowNoActivity', { count: noActivityCount })}
          </ActionButton>
        )}
      </div>

      {chronicleFilter === 'reports' && levelSpans.length > 1 && (
        <div className={css.reportSubToolbar} role="group" aria-label={t('timelineReportHierarchy')}>
          <Chip
            active={levelFilter === 'all'}
            count={Array.from(levelCounts.values()).reduce((a, b) => a + b, 0)}
            onClick={() => { onLevelFilterChange('all') }}
          >
            {t('timelineFilterAll')}
          </Chip>
          {levelSpans.map((span, level) => {
            const count = levelCounts.get(level) ?? 0
            return (
              <Chip
                key={level}
                active={levelFilter === level}
                count={count}
                onClick={() => { onLevelFilterChange(level) }}
              >
                {formatPeriod(span)}
              </Chip>
            )
          })}
        </div>
      )}

      <div className={css.reportFeed}>
        {dayGroups.length === 0
          ? (
              <EmptyState title={t('timelineChronicleEmpty')} />
            )
          : (
              dayGroups.map(group => (
                <div key={group.key} className={css.reportDayGroup}>
                  <div className={css.chronicleDayHeader}>
                    <span className={css.chronicleDayLabel}>{group.label}</span>
                    <span className={css.chronicleDayRule} aria-hidden="true" />
                  </div>
                  <div className={css.chronicleList}>
                    {group.entries.map(entry => (
                      <Fragment key={entry.id}>
                        {entry.kind === 'report'
                          ? renderReportEntry(entry)
                          : entry.kind === 'milestone'
                            ? renderMilestoneEntry(entry)
                            : renderDiscussionEntry(entry)}
                        {entry.gapAfterMs > 0 && (
                          <div className={css.timeGapRow}>
                            <span className={css.timeGapLine} />
                            <span className={css.timeGapLabel}>
                              {t('timelineHiatusGap', {
                                duration: formatDuration(entry.gapAfterMs),
                              })}
                            </span>
                            <span className={css.timeGapLine} />
                          </div>
                        )}
                      </Fragment>
                    ))}
                  </div>
                </div>
              ))
            )}
      </div>
    </section>
  )
}
