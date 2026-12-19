import type { StateDotState, TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ReactNode } from 'react'
import type { CopyKey } from '../locales/index.ts'
import type { StatusTone } from '../ui/index.ts'
import type { TimelinePriority, TimelineProgressParts, TimelineProgressPrecision, TimelineProgressState, TimelineStatus } from './model.ts'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import clsx from 'clsx'
/**
 * Shared presentation helpers and SegmentedProgress bar for Timeline UI.
 */
import { useEffect, useState } from 'react'
import { t } from '../locales/index.ts'
import {
  formatProgress,
  PROGRESS_STATES,

} from './model.ts'
import css from './timeline-header.module.css'

export function timelineDotState(status: TimelineStatus): StateDotState {
  switch (status) {
    case 'active': return 'ongoing'
    case 'done': return 'done'
    case 'blocked': return 'error'
    case 'paused': return 'warning'
    case 'pending':
    case 'retired':
      return 'idle'
  }
}

export function timelineStatusBadgeTone(status: TimelineStatus): StatusTone {
  switch (status) {
    case 'active': return 'business'
    case 'done': return 'success'
    case 'blocked': return 'error'
    case 'paused': return 'warn'
    case 'pending':
    case 'retired':
      return 'neutral'
  }
}

export function priorityBadgeTone(priority: TimelinePriority): StatusTone {
  switch (priority) {
    case 'P0': return 'error'
    case 'P1': return 'warn'
    case 'P2': return 'business'
    case 'P3': return 'neutral'
  }
}

export function tagToneToStatusTone(tone: TagTone): StatusTone {
  switch (tone) {
    case 'success': return 'success'
    case 'info': return 'business'
    case 'warning': return 'warn'
    case 'danger': return 'error'
    default: return 'neutral'
  }
}

export function timelineStatusLabel(status: TimelineStatus): string {
  const key = `timelineStatus${status.charAt(0).toUpperCase()}${status.slice(1)}` as CopyKey
  return t(key)
}

const PART_LABEL_KEYS: Record<TimelineProgressState, CopyKey> = {
  done: 'timelineCompletedWork',
  active: 'timelineActiveWork',
  pending: 'timelinePendingWork',
  blocked: 'timelineBlockedWork',
}

export interface SegmentedProgressProps {
  value: number
  status: TimelineStatus
  label: string
  decimals?: TimelineProgressPrecision
  parts?: TimelineProgressParts | undefined
  size?: 'sm' | 'md'
  className?: string
}

/**
 * Determinate weighted progress bar supporting both segmented 4-state view
 * (with interactive hover/keyboard Tooltip breakdown) and solid single-bar mode.
 */
export function SegmentedProgress({
  value,
  status,
  label,
  decimals = 2,
  parts,
  size = 'md',
  className,
}: SegmentedProgressProps): ReactNode {
  const [hovered, setHovered] = useState<{ part: TimelineProgressState, expanded: boolean } | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const segmented = parts !== undefined

  useEffect(() => {
    if (!segmented && (hovered !== null || dismissed)) {
      setHovered(null)
      setDismissed(false)
      return undefined
    }
    if (hovered === null || hovered.expanded || !segmented || dismissed)
      return undefined
    const timer = window.setTimeout(() => {
      setHovered(current => (current === hovered
        ? { ...current, expanded: true }
        : current))
    }, 500)
    return () => { window.clearTimeout(timer) }
  }, [hovered, segmented, dismissed])

  const select = (part: TimelineProgressState | undefined): void => {
    setHovered(part === undefined
      ? null
      : { part, expanded: false })
  }
  const clear = (): void => {
    setHovered(null)
    setDismissed(false)
  }

  const describe = (state: TimelineProgressState): string => {
    const part = parts?.[state]
    if (part === undefined)
      return ''
    const percent = state === 'done'
      ? formatProgress(part.fraction, decimals)
      : (part.fraction * 100).toFixed(decimals)
    return t(PART_LABEL_KEYS[state], { count: part.leaves, percent })
  }

  const breakdown = PROGRESS_STATES.map(describe).join('\n')
  const hoveredPart = hovered === null
    ? undefined
    : parts?.[hovered.part]
  const titles = hoveredPart?.titles
    .slice(0, hoveredPart.leaves > 6
      ? 5
      : 6)
    .map(title => `- ${title.replace(/\s+/gu, ' ').trim()}`) ?? []
  if (hoveredPart !== undefined && hoveredPart.leaves > 6)
    titles.push('- ...')
  const tooltip = hovered === null
    ? breakdown
    : [
        describe(hovered.part),
        ...(hovered.expanded
          ? titles
          : []),
      ].join('\n')

  const work = (parts?.done.fraction ?? 0) + (parts?.active.fraction ?? 0)
  const bar = (
    <div
      className={clsx(css.progressTrack, size === 'sm'
        ? css.progressSm
        : css.progressMd, className)}
      data-status={status}
      data-segmented={segmented ? 'true' : undefined}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Number(formatProgress(value, decimals))}
      aria-valuetext={segmented
        ? breakdown
        : `${formatProgress(value, decimals)}%`}
      tabIndex={segmented ? 0 : undefined}
      aria-keyshortcuts={segmented ? 'ArrowLeft ArrowRight' : undefined}
      onMouseLeave={clear}
      onBlur={clear}
      onFocus={() => {
        if (!segmented)
          return
        const first = PROGRESS_STATES.find(state => (parts?.[state].fraction ?? 0) > 0)
        select(first)
      }}
      onKeyDown={(event) => {
        if (!segmented)
          return
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          setHovered(null)
          setDismissed(true)
          return
        }
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')
          return
        const visible = PROGRESS_STATES.filter(state => (parts?.[state].fraction ?? 0) > 0)
        if (visible.length === 0)
          return
        event.preventDefault()
        const current = hovered === null
          ? -1
          : visible.indexOf(hovered.part)
        const dir = event.key === 'ArrowRight'
          ? 1
          : -1
        const nextIdx = current < 0
          ? (dir === 1
              ? 0
              : visible.length - 1)
          : (current + dir + visible.length) % visible.length
        select(visible[nextIdx])
      }}
    >
      {!segmented
        ? (
            <span
              className={css.progressSolid}
              data-status={status}
              style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }}
            />
          )
        : (
            <>
              {PROGRESS_STATES.map(state => (
                <span
                  key={state}
                  className={css.progressSeg}
                  data-part={state}
                  aria-hidden="true"
                  style={{ width: `${parts[state].fraction * 100}%` }}
                  onMouseEnter={() => { select(state) }}
                />
              ))}
              {status === 'active' && work > 0 && (
                <span
                  className={css.progressShimmer}
                  aria-hidden="true"
                  style={{ width: `${work * 100}%` }}
                />
              )}
            </>
          )}
    </div>
  )

  return segmented
    ? (
        <Tooltip label={tooltip} disabled={dismissed} side="top" portal maxWidth={360}>
          {bar}
        </Tooltip>
      )
    : bar
}
