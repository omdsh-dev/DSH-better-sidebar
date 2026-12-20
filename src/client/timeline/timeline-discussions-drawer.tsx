import type { ReactNode } from 'react'
import type { TimelineAnnotation, TimelineAnnotationTarget, TimelineView } from './model.ts'
import { IconChevronUpOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
/**
 * Collapsible bottom Discussions Drawer modeled directly on `jobs-drawer.tsx`.
 * Uses Sidebar unified `ActionButton`, `Chip`, and `StatusBadge`.
 */
import { useMemo, useState } from 'react'
import { isZh, t } from '../locales/index.ts'
import { ActionButton, Chip, StatusBadge } from '../ui/index.ts'
import {
  annotationStatusMeta,
  formatPeriod,
  savedPeriod,

} from './model.ts'
import { tagToneToStatusTone } from './segmented-progress.tsx'
import css from './timeline-overlays.module.css'

export interface TimelineDiscussionsDrawerProps {
  view: TimelineView
  open: boolean
  onToggleOpen: (open: boolean) => void
  onSelectTarget: (target: TimelineAnnotationTarget) => void
}

function targetLabel(view: TimelineView, target: TimelineAnnotationTarget): { kind: string, title: string } {
  if (target.kind === 'report') {
    const report = view.reports.find(item => item.id === target.report)
    if (report === undefined) {
      return {
        kind: t('timelineRollup'),
        title: t('timelineDetailUnavailable'),
      }
    }
    const period = savedPeriod(report) ?? Math.max(60_000, report.end - report.start)
    return {
      kind: formatPeriod(period),
      title: new Date(report.end).toLocaleString(isZh()
        ? 'zh-CN'
        : 'en', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
    }
  }
  const tree = view.trees.find(item => item.id === target.tree)
  if (target.kind === 'tree') {
    return {
      kind: t('timelinePlanTarget'),
      title: tree?.title ?? t('timelineDetailUnavailable'),
    }
  }
  const task = tree?.tasks.find(item => item.id === target.task)
  return {
    kind: t('timelineKindTask'),
    title: task?.title ?? t('timelineDetailUnavailable'),
  }
}

function isUnresolved(note: TimelineAnnotation): boolean {
  if (note.control !== undefined)
    return note.control.outcome === null
  return note.reply === null
}

export function TimelineDiscussionsDrawer({
  view,
  open,
  onToggleOpen,
  onSelectTarget,
}: TimelineDiscussionsDrawerProps): ReactNode {
  const [filter, setFilter] = useState<'all' | 'open'>('all')

  const sorted = useMemo(
    () => [...view.annotations].sort((a, b) => b.createdAt - a.createdAt),
    [view.annotations],
  )
  const unresolvedCount = useMemo(
    () => sorted.reduce((acc, item) => acc + (isUnresolved(item)
      ? 1
      : 0), 0),
    [sorted],
  )
  const visible = useMemo(
    () => (filter === 'open'
      ? sorted.filter(isUnresolved)
      : sorted),
    [sorted, filter],
  )

  if (sorted.length === 0)
    return null

  return (
    <section className={css.drawer} aria-label={t('timelineDiscussionHistory')}>
      <ActionButton
        variant="ghost"
        className={css.drawerBar}
        aria-expanded={open}
        onClick={() => { onToggleOpen(!open) }}
      >
        <span className={css.drawerTitle}>{t('timelineDiscussionHistory')}</span>
        <span className={css.drawerCount}>
          {unresolvedCount > 0
            ? t('timelineDiscussionsCountOpen', { total: sorted.length, open: unresolvedCount })
            : t('timelineDiscussionsCount', { total: sorted.length })}
        </span>
        <span className={css.drawerChev} data-open={open ? 'true' : 'false'} aria-hidden="true">
          <IconChevronUpOutlineRegular size={12} />
        </span>
      </ActionButton>
      {open && (
        <div className={css.drawerBody}>
          {unresolvedCount > 0 && (
            <div className={css.drawerFilterRow}>
              <Chip active={filter === 'all'} count={sorted.length} onClick={() => { setFilter('all') }}>
                {t('timelineFilterAll')}
              </Chip>
              <Chip active={filter === 'open'} count={unresolvedCount} onClick={() => { setFilter('open') }}>
                {t('timelineFilterUnresolved')}
              </Chip>
            </div>
          )}
          <div className={css.drawerRows}>
            {visible.map((note) => {
              const info = targetLabel(view, note.target)
              const meta = annotationStatusMeta(note)
              return (
                <button
                  key={note.id}
                  type="button"
                  className={css.drawerRow}
                  onClick={() => { onSelectTarget(note.target) }}
                >
                  <span className={css.drawerRowTop}>
                    <StatusBadge tone="neutral" surface="soft">{info.kind}</StatusBadge>
                    <span className={css.drawerTargetTitle} title={info.title}>{info.title}</span>
                    <StatusBadge tone={tagToneToStatusTone(meta.tone)} surface="soft">
                      {t(meta.labelKey)}
                    </StatusBadge>
                  </span>
                  <span className={css.drawerMessage}>{note.text}</span>
                  {note.reply !== null && (
                    <span className={css.drawerReply}>
                      {t('timelineAnnotationAgent')}
                      :
                      {note.reply.text}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}
