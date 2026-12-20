import type { ReactNode, SyntheticEvent } from 'react'
import type { Context } from '../../shared/context-types.ts'
import type { MarkdownCopyLabels } from '../editor/markdown-labels.tsx'
import type { TimelineAnnotation, TimelineAnnotationTarget, TimelinePriority, TimelineProgressPrecision, TimelineReport, TimelineStatus, TimelineTask, TimelineTree, TimelineView } from './model.ts'
import type { AnnotationDraft, TimelineDetailTarget } from './view-store.ts'
import {
  IconCheckOutlineRegular,
  IconChevronLeftOutlineRegular,
  IconChevronRightOutlineRegular,
  IconChevronsUpDownOutlineRegular,
  IconDownloadOutlineRegular,
  IconListPenOutlineRegular,
  IconPauseOutlineRegular,
  IconPlayOutlineRegular,
  IconQuestionOutlineRegular,
  IconQueueOutlineRegular,
  IconTrashOutlineRegular,
  MarkdownDelegateProvider,
  MarkdownText,
  StateDot,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
/**
 * Persistent draggable/resizable `FloatingWindow` detail view for Tasks, Plans,
 * and Reports (`v7` — rebuilt completely on Sidebar's unified UI kit).
 *
 * Uses:
 * - `FloatingWindow` with `titleLeading` (`IconButton`), `toolbar` (status + priority + control),
 *   scrollable body (`bg-base` content cards over `bg-layer-1` chrome), and `footer` (discussion composer)
 * - Sidebar UI kit: `ActionButton`, `Callout`, `Disclosure`, `EmptyState`, `FactList`,
 *   `Field`, `IconButton`, `ListRow`, `Menu`, `Notice`, `SectionHeader`, `StatusBadge`, `TextArea`
 * - Zero raw host `Button` or `Tag`
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { markdownTextProps } from '../editor/markdown-labels.tsx'
import { useMarkdownSurface } from '../editor/use-markdown-surface.ts'
import { isZh, t } from '../locales/index.ts'
import { FloatingWindow } from '../shell/floating-window.tsx'
import {
  ActionButton,
  Callout,
  Disclosure,
  EmptyState,
  FactList,
  Field,
  IconButton,
  ListRow,
  Menu,
  Notice,
  SectionHeader,
  StatusBadge,
  TextArea,
} from '../ui/index.ts'
import { newAnnotationId, requestControl, saveAnnotation, setPriority } from './actions.ts'
import {
  annotationStatusMeta,
  CONTROL_WAIT_MS,
  correlateReportsForTask,
  correlateTasksForReport,
  estimateTreeTiming,
  formatDuration,
  formatMinutes,
  formatPeriod,
  formatProgress,
  formatWeight,
  latestControl,
  measureAll,
  MINUTE_MS,
  pendingControl,
  prioritiesOf,
  reportEffectiveWindow,
  savedPeriod,
  TIMELINE_PRIORITIES,

} from './model.ts'
import {
  priorityBadgeTone,
  SegmentedProgress,
  tagToneToStatusTone,
  timelineDotState,
  timelineStatusBadgeTone,
  timelineStatusLabel,
} from './segmented-progress.tsx'
import css from './timeline-overlays.module.css'
import reportsCss from './timeline-reports.module.css'
import treeCss from './timeline-tree.module.css'
import { EMPTY_DRAFT, targetDraftKey } from './view-store.ts'

function markdownLabels(): MarkdownCopyLabels {
  return {
    copyLabel: t('copy'),
    copiedLabel: t('copied'),
    codeLabel: t('codeBlockTitle'),
    wrapLabel: t('codeBlockWrap'),
    unwrapLabel: t('codeBlockUnwrap'),
  }
}

function formatDateTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0)
    return '—'
  return new Date(ms).toLocaleString(isZh()
    ? 'zh-CN'
    : 'en', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function TimelineMarkdown({ text, ctx, sessionId }: { text: string, ctx: Context, sessionId: string }): ReactNode {
  const surface = useMarkdownSurface({ ctx, sessionId })
  const labels = useMemo(() => markdownLabels(), [])
  return (
    <div className={css.markdownBody} ref={surface.surfaceRef}>
      <MarkdownDelegateProvider openFile={surface.openFile}>
        <MarkdownText {...markdownTextProps(surface.rewrite(text), labels)} />
      </MarkdownDelegateProvider>
    </div>
  )
}

function AnnotationsThread({
  annotations,
  ctx,
  sessionId,
}: {
  annotations: readonly TimelineAnnotation[]
  ctx: Context
  sessionId: string
}): ReactNode {
  return (
    <section className={css.detailCard}>
      <SectionHeader label={t('timelineAnnotations')} count={annotations.length} className={css.detailCardHeader} />
      <div className={css.detailCardBody}>
        {annotations.length === 0
          ? (
              <Notice kind="hint" tone="inline">{t('timelineEmptyAnnotations')}</Notice>
            )
          : (
              <ol className={css.annotationList} aria-live="polite">
                {annotations.map((annotation) => {
                  const meta = annotationStatusMeta(annotation)
                  return (
                    <li
                      key={annotation.id}
                      className={css.annotationItem}
                      data-resolved={annotation.reply !== null
                        ? 'true'
                        : undefined}
                    >
                      <div className={css.annotationHead}>
                        <span className={css.annotationAuthor}>
                          {t(annotation.control === undefined
                            ? 'timelineAnnotationUser'
                            : 'timelineControlRequest')}
                        </span>
                        <time className={css.annotationTime} dateTime={new Date(annotation.createdAt).toISOString()}>
                          {formatDateTime(annotation.createdAt)}
                        </time>
                        <StatusBadge tone={tagToneToStatusTone(meta.tone)} surface="soft" className={css.annotationStatus}>
                          {t(meta.labelKey)}
                        </StatusBadge>
                      </div>
                      <TimelineMarkdown text={annotation.text} ctx={ctx} sessionId={sessionId} />
                      {annotation.reply !== null && (
                        <div className={css.annotationReply}>
                          <div className={css.annotationHead}>
                            <span className={css.annotationAuthor}>{t('timelineAnnotationAgent')}</span>
                            <time className={css.annotationTime} dateTime={new Date(annotation.reply.createdAt).toISOString()}>
                              {formatDateTime(annotation.reply.createdAt)}
                            </time>
                          </div>
                          <TimelineMarkdown text={annotation.reply.text} ctx={ctx} sessionId={sessionId} />
                        </div>
                      )}
                    </li>
                  )
                })}
              </ol>
            )}
      </div>
    </section>
  )
}

function AnnotationFooter({
  target,
  tree,
  taskTitle,
  draft,
  disabled,
  ctx,
  sessionId,
  onUpdateDraft,
}: {
  target: TimelineAnnotationTarget
  tree?: TimelineTree
  taskTitle?: string
  draft: AnnotationDraft
  disabled?: boolean
  ctx: Context
  sessionId: string
  onUpdateDraft: (patch: Partial<AnnotationDraft>) => void
}): ReactNode {
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const sendingRef = useRef(false)
  const inputId = useId()

  useEffect(() => {
    if (draft.open)
      inputRef.current?.focus()
  }, [draft.open])

  const submit = async (event: SyntheticEvent): Promise<void> => {
    event.preventDefault()
    if (sendingRef.current || draft.busy || !draft.text.trim())
      return
    sendingRef.current = true
    const id = draft.id ?? newAnnotationId()
    onUpdateDraft({ id, busy: true, messageKey: null })
    try {
      const result = await saveAnnotation(ctx, sessionId, {
        id,
        target,
        text: draft.text,
        tree,
        taskTitle,
      })
      onUpdateDraft({
        ...EMPTY_DRAFT,
        messageKey: result.notified ? 'timelineAnnotationSaved' : 'timelineAnnotationNotifyFailed',
      })
    }
    catch {
      onUpdateDraft({ busy: false, messageKey: 'timelineAnnotationSaveFailed' })
    }
    finally {
      sendingRef.current = false
    }
  }

  return (
    <div className={css.windowFooter}>
      {draft.open
        ? (
            <form
              className={css.composerForm}
              aria-busy={draft.busy}
              onSubmit={(event) => { void submit(event) }}
            >
              <Field label={t('timelineAddAnnotation')} htmlFor={inputId} className={css.composerField}>
                <TextArea
                  id={inputId}
                  ref={inputRef}
                  value={draft.text}
                  maxLength={4000}
                  rows={3}
                  placeholder={t('timelineAnnotationPlaceholder')}
                  disabled={draft.busy}
                  data-window-no-drag=""
                  onChange={(event) => {
                    onUpdateDraft({ text: event.currentTarget.value, id: null, messageKey: null })
                  }}
                />
              </Field>
              <div className={css.composerActions}>
                <span className={css.composerCount}>
                  {draft.text.length.toLocaleString()}
                  {' '}
                  / 4,000
                </span>
                <ActionButton
                  variant="ghost"
                  size="sm"
                  disabled={draft.busy}
                  onClick={() => { onUpdateDraft(EMPTY_DRAFT) }}
                >
                  {t('cancel')}
                </ActionButton>
                <ActionButton
                  variant="primary"
                  size="sm"
                  type="submit"
                  busy={draft.busy}
                  disabled={!draft.text.trim()}
                >
                  {t('timelineSendAnnotation')}
                </ActionButton>
              </div>
            </form>
          )
        : (
            <div className={css.detailFooterRow}>
              <div className={css.detailFooterStart}>
                {draft.messageKey !== null && (
                  <Notice
                    kind={draft.messageKey === 'timelineAnnotationSaveFailed'
                      ? 'error'
                      : 'hint'}
                    tone="inline"
                  >
                    {t(draft.messageKey)}
                  </Notice>
                )}
              </div>
              <ActionButton
                variant="outline"
                size="sm"
                disabled={disabled === true}
                onClick={() => { onUpdateDraft({ open: true, messageKey: null }) }}
              >
                <IconListPenOutlineRegular size={14} />
                <span>{t('timelineAddAnnotation')}</span>
              </ActionButton>
            </div>
          )}
    </div>
  )
}

function ResourceToolbar({
  ctx,
  sessionId,
  tree,
  task,
  status,
  eyebrow,
  view,
  now,
  onExport,
  onDelete,
  running,
}: {
  ctx: Context
  sessionId: string
  tree: TimelineTree
  task?: TimelineTask
  status: TimelineStatus
  eyebrow: string
  view: TimelineView
  now: number
  onExport?: () => void
  onDelete?: () => void
  running?: boolean
}): ReactNode {
  const sendingRef = useRef(false)
  const [busy, setBusy] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [errorKey, setErrorKey] = useState<'timelineControlFailed' | 'timelinePriorityFailed' | null>(null)
  const updatedAt = task?.updatedAt ?? Math.max(tree.createdAt, ...tree.tasks.map(item => item.updatedAt))

  useEffect(() => {
    setErrorKey(null)
  }, [status, updatedAt])

  const target = task === undefined
    ? { kind: 'tree' as const, tree: tree.id }
    : { kind: 'task' as const, tree: tree.id, task: task.id }
  const receipt = pendingControl(view.annotations, target, view.trees, now) ?? latestControl(view.annotations, target)
  const control = receipt?.control
  const unconfirmed = control?.outcome === null
  const waiting = receipt !== undefined && unconfirmed && now - receipt.createdAt < CONTROL_WAIT_MS
  const retry = unconfirmed || control?.outcome?.status === 'answered'
  const available = status !== 'done' && status !== 'retired' && tree.tasks.some(item => item.status !== 'retired')
  const action: 'pause' | 'resume' = retry
    ? control.action
    : status === 'active'
      ? 'pause'
      : 'resume'
  const buttonLabel = status === 'done'
    ? t('timelineTaskCompleted')
    : waiting
      ? t(action === 'pause'
          ? 'timelinePausePending'
          : 'timelineResumePending')
      : retry
        ? t(action === 'pause'
            ? 'timelineRetryPause'
            : 'timelineRetryResume')
        : task === undefined
          ? t(action === 'pause'
              ? 'timelinePausePlan'
              : 'timelineResumePlan')
          : t(action === 'pause'
              ? 'timelinePauseTask'
              : 'timelineResumeTask')

  const tooltipText = busy
    ? t('timelineSendingRequest')
    : waiting
      ? `${buttonLabel} · ${t(control.delivery === 'unknown'
        ? 'timelineControlDeliveryUnknown'
        : 'timelineControlWaitingHint')}`
      : retry
        ? `${buttonLabel} · ${t('timelineControlUnconfirmedHint')}`
        : `${buttonLabel} · ${t('timelineControlHint')}`

  const perform = async (fn: () => Promise<void>, isPriority = false): Promise<void> => {
    if (sendingRef.current)
      return
    sendingRef.current = true
    setBusy(true)
    setErrorKey(null)
    try {
      await fn()
    }
    catch {
      setErrorKey(isPriority ? 'timelinePriorityFailed' : 'timelineControlFailed')
    }
    finally {
      sendingRef.current = false
      setBusy(false)
    }
  }

  const parentPriority = task?.parent == null
    ? null
    : (prioritiesOf(tree.tasks).get(task.parent) ?? null)
  const effectivePriority = task === undefined
    ? null
    : (task.priority ?? parentPriority)

  return (
    <div className={css.detailToolbarWrap}>
      <div className={css.detailToolbarRow}>
        <div className={css.detailToolbarLeft}>
          <StatusBadge
            tone={timelineStatusBadgeTone(status)}
            surface="soft"
            leading={<StateDot state={timelineDotState(status)} size={5} />}
          >
            {timelineStatusLabel(status)}
          </StatusBadge>
          <span className={css.detailEyebrow} title={eyebrow}>{eyebrow}</span>
        </div>

        <div className={css.detailToolbarActions}>
          {task !== undefined && (
            <Menu
              open={menuOpen}
              onClose={() => { setMenuOpen(false) }}
              align="end"
              portal
              compact
              autoFocus
              selectedId={task.priority ?? 'none'}
              anchor={(
                <ActionButton
                  variant="outline"
                  size="sm"
                  disabled={busy || status === 'retired'}
                  aria-label={`${t('timelinePriority')}: ${effectivePriority ?? t('timelineNoPriority')}`}
                  title={t('timelinePriorityHint')}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  onClick={() => { setMenuOpen(open => !open) }}
                >
                  <IconQueueOutlineRegular size={13} />
                  <span>{effectivePriority ?? t('timelineNoPriority')}</span>
                  <IconChevronsUpDownOutlineRegular size={11} />
                </ActionButton>
              )}
              items={[
                ...TIMELINE_PRIORITIES.map(value => ({
                  id: value,
                  label: (
                    <span className={css.priorityOption}>
                      <StatusBadge tone={priorityBadgeTone(value)} surface="soft">{value}</StatusBadge>
                      <span>{t(`timelinePriority${value}`)}</span>
                    </span>
                  ),
                })),
                {
                  id: 'none',
                  label: parentPriority === null
                    ? t('timelineNoPriority')
                    : `${t('timelineInheritedPriority')}: ${parentPriority}`,
                },
              ]}
              onSelect={(value) => {
                setMenuOpen(false)
                const next: TimelinePriority | null = TIMELINE_PRIORITIES.find(item => item === value) ?? null
                if (next !== task.priority) {
                  void perform(() => setPriority(ctx, sessionId, tree.id, task.id, next), true)
                }
              }}
            />
          )}

          {available && (
            <Tooltip label={tooltipText} side="top" portal>
              <ActionButton
                variant="outline"
                size="sm"
                disabled={busy || waiting}
                data-action={action}
                onClick={() => {
                  void perform(async () => {
                    await requestControl(ctx, sessionId, {
                      action,
                      tree,
                      ...(task === undefined
                        ? {}
                        : { task }),
                    })
                  })
                }}
              >
                {action === 'pause'
                  ? <IconPauseOutlineRegular size={13} />
                  : <IconPlayOutlineRegular size={13} />}
                <span>{buttonLabel}</span>
              </ActionButton>
            </Tooltip>
          )}

          {onExport !== undefined && (
            <IconButton
              size="sm"
              icon={<IconDownloadOutlineRegular size={14} />}
              label={t('timelineExportTree')}
              title={t('timelineExportTree')}
              onClick={onExport}
            />
          )}

          {onDelete !== undefined && (
            <IconButton
              size="sm"
              danger
              disabled={running === true}
              icon={<IconTrashOutlineRegular size={14} />}
              label={t('timelineDeleteTree')}
              title={t('timelineDeleteTree')}
              onClick={onDelete}
            />
          )}
        </div>
      </div>
      {errorKey !== null && <Notice kind="error" tone="inline">{t(errorKey)}</Notice>}
    </div>
  )
}

export interface TimelineDetailWindowProps {
  ctx: Context
  sessionId: string
  view: TimelineView
  stack: readonly TimelineDetailTarget[]
  decimals: TimelineProgressPrecision
  now: number
  running: boolean
  drafts: Readonly<Record<string, AnnotationDraft>>
  onClose: () => void
  onBack: () => void
  onPush: (target: TimelineDetailTarget) => void
  onUpdateDraft: (key: string, patch: Partial<AnnotationDraft>) => void
  onExportTree: (tree: TimelineTree) => void
  onDeleteTree: (tree: TimelineTree) => void
}

export function TimelineDetailWindow(props: TimelineDetailWindowProps): ReactNode {
  const {
    ctx,
    sessionId,
    view,
    stack,
    decimals,
    now,
    running,
    drafts,
    onClose,
    onBack,
    onPush,
    onUpdateDraft,
    onExportTree,
    onDeleteTree,
  } = props

  const current = stack[stack.length - 1]
  if (current === undefined)
    return null

  const draftKey = targetDraftKey(current)
  const draft = drafts[draftKey] ?? EMPTY_DRAFT
  const updateDraft = (patch: Partial<AnnotationDraft>): void => {
    onUpdateDraft(draftKey, patch)
  }

  const canGoBack = stack.length > 1
  const backButton = canGoBack
    ? (
        <IconButton
          size="sm"
          icon={<IconChevronLeftOutlineRegular size={14} />}
          label={t('windowBack')}
          title={t('windowBack')}
          onClick={onBack}
        />
      )
    : undefined

  if (current.kind === 'task') {
    const tree = view.trees.find(item => item.id === current.tree)
    const task = tree?.tasks.find(item => item.id === current.task)
    if (tree === undefined || task === undefined) {
      return (
        <FloatingWindow
          title={t('timelineDetails')}
          titleLeading={backButton}
          onClose={onClose}
          initialSize={{ width: 520, height: 420 }}
          bodyLayout="scroll"
        >
          <EmptyState title={t('timelineDetailUnavailable')} tone="page" />
        </FloatingWindow>
      )
    }

    const measure = measureAll(tree.tasks).get(task.id)
    const status = measure?.status ?? task.status
    const progress = measure?.progress ?? 0
    const isGroup = tree.tasks.some(child => child.parent === task.id && child.status !== 'retired')
    const taskNotes = view.annotations.filter(
      note => note.target.kind === 'task' && note.target.tree === tree.id && note.target.task === task.id,
    )
    const relatedReports = correlateReportsForTask(task, view.reports)
    const effectiveRemainingMs = status !== 'done'
      && measure?.remaining !== null
      && measure?.remaining !== undefined
      && measure.remaining > 0
      ? measure.remaining
      : null

    const facts = [
      {
        key: 'weight',
        label: t('timelineDurationWeight'),
        value: (
          <span className={css.factWithHelp}>
            <span>{formatWeight(task.timeShare)}</span>
            <Tooltip label={t('timelineWeightHint')} side="top" portal maxWidth={320}>
              <span className={css.helpMark} tabIndex={0} aria-label={t('timelineWeightHint')}>
                <IconQuestionOutlineRegular size={12} />
              </span>
            </Tooltip>
          </span>
        ),
        mono: true,
      },
      ...(isGroup
        ? [
            {
              key: 'mode',
              label: t('timelineExecutionMode'),
              value: t(task.mode === 'parallel'
                ? 'timelineModeParallel'
                : 'timelineModeSerial'),
            },
          ]
        : [
            {
              key: 'units',
              label: t('timelineCompletedUnits'),
              value: `${task.done[0]} / ${task.done[1]}`,
              mono: true,
            },
          ]),
      ...(effectiveRemainingMs !== null
        ? [
            {
              key: 'remaining',
              label: t('timelineRemaining'),
              value: `≈${formatMinutes(Math.max(1, Math.round(effectiveRemainingMs / MINUTE_MS)))}`,
              mono: true,
            },
          ]
        : []),
      ...(task.updatedAt > 0
        ? [
            {
              key: 'updated',
              label: t('timelineUpdatedAt'),
              value: formatDateTime(task.updatedAt),
              mono: true,
            },
          ]
        : []),
    ]

    return (
      <FloatingWindow
        title={task.title}
        titleLeading={backButton}
        onClose={onClose}
        initialSize={{ width: 560, height: 560 }}
        bodyLayout="scroll"
        toolbar={(
          <ResourceToolbar
            ctx={ctx}
            sessionId={sessionId}
            tree={tree}
            task={task}
            status={status}
            eyebrow={tree.title}
            view={view}
            now={now}
          />
        )}
        footer={(
          <AnnotationFooter
            target={{ kind: 'task', tree: tree.id, task: task.id }}
            tree={tree}
            taskTitle={task.title}
            draft={draft}
            disabled={status === 'retired'}
            ctx={ctx}
            sessionId={sessionId}
            onUpdateDraft={updateDraft}
          />
        )}
      >
        <div className={css.detailBody}>
          <div className={css.detailCard}>
            <div className={css.detailProgressHead}>
              <span className={css.detailProgressLabel}>{t('timelineProgress')}</span>
              <span className={css.detailProgressValue}>
                {formatProgress(progress, decimals)}
                %
              </span>
            </div>
            <SegmentedProgress value={progress} status={status} label={t('timelineProgress')} decimals={decimals} size="sm" />
            <div className={css.detailFactsWrap}>
              <FactList facts={facts} />
            </div>
          </div>

          {task.note !== '' && (
            <Callout
              label={t('timelineLatestNote')}
              tone={status === 'blocked'
                ? 'error'
                : status === 'paused'
                  ? 'warn'
                  : 'business'}
            >
              <TimelineMarkdown text={task.note} ctx={ctx} sessionId={sessionId} />
            </Callout>
          )}

          {task.description !== '' && (
            <section className={css.detailCard}>
              <SectionHeader label={t('timelineTaskDescription')} className={css.detailCardHeader} />
              <div className={css.detailCardBody}>
                <TimelineMarkdown text={task.description} ctx={ctx} sessionId={sessionId} />
              </div>
            </section>
          )}

          {task.details !== '' && (
            <section className={css.detailCard}>
              <SectionHeader label={t('timelineDetails')} className={css.detailCardHeader} />
              <div className={css.detailCardBody}>
                <TimelineMarkdown text={task.details} ctx={ctx} sessionId={sessionId} />
              </div>
            </section>
          )}

          <AnnotationsThread annotations={taskNotes} ctx={ctx} sessionId={sessionId} />

          {relatedReports.length > 0 && (
            <div className={css.detailDisclosureCard}>
              <Disclosure summary={t('timelineRelatedReports')} meta={relatedReports.length}>
                <div className={css.detailListStack}>
                  {relatedReports.map((rel) => {
                    const span = savedPeriod(rel) ?? Math.max(MINUTE_MS, rel.end - rel.start)
                    return (
                      <ListRow
                        key={rel.id}
                        data-report-id={rel.id}
                        titleAs="button"
                        onTitleClick={() => { onPush({ kind: 'report', report: rel.id }) }}
                        leading={(
                          <span className={reportsCss.reportLevelBadge} data-level={Math.min(3, rel.level)}>
                            {formatPeriod(span)}
                          </span>
                        )}
                        title={rel.summary.progress[0] ?? '—'}
                        meta={(
                          <>
                            <span>{formatDateTime(rel.end)}</span>
                            <IconChevronRightOutlineRegular size={12} />
                          </>
                        )}
                      />
                    )
                  })}
                </div>
              </Disclosure>
            </div>
          )}

          <div className={css.detailDisclosureCard}>
            <Disclosure summary={t('timelineTaskHistory')} meta={task.history.length}>
              {task.history.length === 0
                ? (
                    <Notice kind="hint" tone="inline">{t('timelineEmptyTaskHistory')}</Notice>
                  )
                : (
                    <ol className={css.historyList}>
                      {task.history.toReversed().map((revision, index) => (
                        <li key={task.history.length - index} className={css.historyItem}>
                          <div className={css.annotationHead}>
                            <time className={css.annotationTime} dateTime={new Date(revision.at).toISOString()}>
                              {formatDateTime(revision.at)}
                            </time>
                            <StatusBadge tone={timelineStatusBadgeTone(revision.status)} surface="soft">
                              {timelineStatusLabel(revision.status)}
                            </StatusBadge>
                            <span className={css.historyPct}>
                              {revision.previousProgress === null
                                || formatProgress(revision.previousProgress, decimals) === formatProgress(revision.progress, decimals)
                                ? `${formatProgress(revision.progress, decimals)}%`
                                : `${formatProgress(revision.previousProgress, decimals)}% → ${formatProgress(revision.progress, decimals)}%`}
                            </span>
                          </div>
                          {revision.title !== '' && revision.title !== task.title && (
                            <div className={css.historyTitle}>{revision.title}</div>
                          )}
                          {revision.note !== '' && <TimelineMarkdown text={revision.note} ctx={ctx} sessionId={sessionId} />}
                          {revision.details !== '' && <TimelineMarkdown text={revision.details} ctx={ctx} sessionId={sessionId} />}
                        </li>
                      ))}
                    </ol>
                  )}
            </Disclosure>
          </div>
        </div>
      </FloatingWindow>
    )
  }

  if (current.kind === 'tree') {
    const tree = view.trees.find(item => item.id === current.tree)
    if (tree === undefined) {
      return (
        <FloatingWindow title={t('timelineDetails')} titleLeading={backButton} onClose={onClose} bodyLayout="scroll">
          <EmptyState title={t('timelineDetailUnavailable')} tone="page" />
        </FloatingWindow>
      )
    }
    const measures = measureAll(tree.tasks)
    const overall = measures.get(null)
    const status = overall?.status ?? 'pending'
    const progress = overall?.progress ?? 0
    const parents = new Set(tree.tasks.filter(item => item.status !== 'retired').map(item => item.parent))
    const leaves = tree.tasks.filter(item => item.status !== 'retired' && !parents.has(item.id))
    const doneLeaves = leaves.filter(item => item.status === 'done').length
    const timing = estimateTreeTiming(tree, overall, running, now, view.reports)
    const planNotes = view.annotations.filter(
      note => note.target.kind === 'tree' && note.target.tree === tree.id,
    )
    const facts = [
      {
        key: 'leaves',
        label: t('timelineLeafTasks'),
        value: `${doneLeaves} / ${leaves.length}`,
        mono: true,
      },
      ...(timing.activeWorkMs !== null && timing.activeWorkMs > 0
        ? [
            {
              key: 'activeWork',
              label: t('timelineCoveredWork'),
              value: formatDuration(timing.activeWorkMs),
              mono: true,
            },
          ]
        : []),
      {
        key: 'elapsed',
        label: t('timelineCalendarSpan'),
        value: formatMinutes(Math.floor(timing.elapsedMs / MINUTE_MS)),
        mono: true,
      },
      ...(timing.showEstimate
        ? [
            {
              key: 'eta',
              label: t('timelineRemaining'),
              value: timing.remainingMs === null
                ? t('timelineUnknown')
                : `≈${timing.remainingMs < MINUTE_MS
                  ? formatDuration(timing.remainingMs)
                  : formatMinutes(Math.max(1, Math.round(timing.remainingMs / MINUTE_MS)))}`,
              mono: true,
            },
          ]
        : []),
      ...(timing.estimatedEndAt !== null
        ? [
            {
              key: 'etaEnd',
              label: t('timelineEstimatedEnd'),
              value: formatDateTime(timing.estimatedEndAt),
              mono: true,
            },
          ]
        : []),
      ...(timing.estimatedTotalMs !== null && timing.showEstimate
        ? [
            {
              key: 'etaTotal',
              label: t('timelineEstimatedTotal'),
              value: `≈${formatMinutes(Math.max(1, Math.round(timing.estimatedTotalMs / MINUTE_MS)))}`,
              mono: true,
            },
          ]
        : []),
      ...(tree.createdAt > 0
        ? [
            {
              key: 'created',
              label: t('timelineCreatedAt'),
              value: formatDateTime(tree.createdAt),
              mono: true,
            },
          ]
        : []),
    ]

    return (
      <FloatingWindow
        title={tree.title}
        titleLeading={backButton}
        onClose={onClose}
        initialSize={{ width: 540, height: 520 }}
        bodyLayout="scroll"
        toolbar={(
          <ResourceToolbar
            ctx={ctx}
            sessionId={sessionId}
            tree={tree}
            status={status}
            eyebrow={t('timelinePlanTarget')}
            view={view}
            now={now}
            running={running}
            onExport={() => { onExportTree(tree) }}
            onDelete={() => { onDeleteTree(tree) }}
          />
        )}
        footer={(
          <AnnotationFooter
            target={{ kind: 'tree', tree: tree.id }}
            tree={tree}
            draft={draft}
            disabled={status === 'retired'}
            ctx={ctx}
            sessionId={sessionId}
            onUpdateDraft={updateDraft}
          />
        )}
      >
        <div className={css.detailBody}>
          <div className={css.detailCard}>
            <div className={css.detailProgressHead}>
              <span className={css.detailProgressLabel}>{t('timelineProgress')}</span>
              <span className={css.detailProgressValue}>
                {formatProgress(progress, decimals)}
                %
              </span>
            </div>
            <SegmentedProgress value={progress} status={status} label={t('timelineProgress')} decimals={decimals} size="sm" />
            <div className={css.detailFactsWrap}>
              <FactList facts={facts} />
            </div>
          </div>

          {tree.description !== '' && (
            <section className={css.detailCard}>
              <SectionHeader label={t('timelineTaskDescription')} className={css.detailCardHeader} />
              <div className={css.detailCardBody}>
                <TimelineMarkdown text={tree.description} ctx={ctx} sessionId={sessionId} />
              </div>
            </section>
          )}

          <AnnotationsThread annotations={planNotes} ctx={ctx} sessionId={sessionId} />
        </div>
      </FloatingWindow>
    )
  }

  // Report Detail
  const report: TimelineReport | undefined = view.reports.find(item => item.id === current.report)
  if (report === undefined) {
    return (
      <FloatingWindow title={t('timelineDetails')} titleLeading={backButton} onClose={onClose} bodyLayout="scroll">
        <EmptyState title={t('timelineSelectReport')} tone="page" />
      </FloatingWindow>
    )
  }
  const period = savedPeriod(report)
  const win = reportEffectiveWindow(report)
  const reportNotes = view.annotations.filter(
    note => note.target.kind === 'report' && note.target.report === report.id,
  )
  const reportFacts = [
    {
      key: 'effectiveRange',
      label: t('timelineEffectiveWindow'),
      value: `${formatDateTime(win.start)} – ${formatDateTime(win.end)}`,
      mono: true,
    },
    ...(win.isBurst && (win.start !== report.start || win.end !== report.end)
      ? [
          {
            key: 'range',
            label: t('timelineCoverageWindow'),
            value: `${formatDateTime(report.start)} – ${formatDateTime(report.end)}`,
            mono: true,
          },
        ]
      : []),
    ...(report.workMs !== undefined && report.workMs > 0
      ? [
          {
            key: 'work',
            label: t('timelineCoveredWork'),
            value: formatDuration(report.workMs),
            mono: true,
          },
        ]
      : [
          {
            key: 'duration',
            label: t('timelineReportDuration'),
            value: formatDuration(win.end - win.start),
            mono: true,
          },
        ]),
    {
      key: 'tools',
      label: t('timelineToolCalls'),
      value: String(report.toolCount),
      mono: true,
    },
    ...(period === undefined
      ? []
      : [
          {
            key: 'cadence',
            label: t('timelineSavedPeriod'),
            value: formatPeriod(period),
            mono: true,
          },
        ]),
  ]
  const childReports = report.children
    .map(childId => view.reports.find(candidate => candidate.id === childId))
    .filter((child): child is TimelineReport => child !== undefined)
  const windowTasks = correlateTasksForReport(view.trees, report)

  return (
    <FloatingWindow
      title={`${t('timelineRollup')} · ${period !== undefined
        ? formatPeriod(period)
        : t('timelineLevel', { level: report.level + 1 })}`}
      titleLeading={backButton}
      onClose={onClose}
      initialSize={{ width: 560, height: 560 }}
      bodyLayout="scroll"
      toolbar={(
        <div className={css.detailToolbarRow}>
          <div className={css.detailToolbarLeft}>
            <span className={reportsCss.reportLevelBadge} data-level={Math.min(3, report.level)}>
              {period !== undefined
                ? formatPeriod(period)
                : t('timelineLevel', { level: report.level + 1 })}
            </span>
            <span className={css.detailEyebrow}>{t('timelineLevel', { level: report.level + 1 })}</span>
          </div>
          <StatusBadge
            tone={report.source === 'no-activity'
              ? 'neutral'
              : 'business'}
            surface="soft"
          >
            {report.source === 'no-activity'
              ? t('timelineNoActivityLabel')
              : report.workMs !== undefined && report.workMs > 0
                ? t('timelineWorkDuration', {
                    duration: formatDuration(report.workMs),
                  })
                : formatDuration(win.end - win.start)}
          </StatusBadge>
        </div>
      )}
      footer={(
        <AnnotationFooter
          target={{ kind: 'report', report: report.id }}
          draft={draft}
          ctx={ctx}
          sessionId={sessionId}
          onUpdateDraft={updateDraft}
        />
      )}
    >
      <div className={css.detailBody}>
        <div className={css.detailCard}>
          <FactList facts={reportFacts} />
        </div>

        {report.summary.userActions.length > 0 && (
          <Callout label={t('timelineUserActions')} tone="warn">
            <ul className={css.reportDetailBullets}>
              {report.summary.userActions.map((line, idx) => (
                <li key={idx}><TimelineMarkdown text={line} ctx={ctx} sessionId={sessionId} /></li>
              ))}
            </ul>
          </Callout>
        )}

        {report.summary.uncertainties.length > 0 && (
          <Callout label={t('timelineUncertainties')} tone="business">
            <ul className={css.reportDetailBullets}>
              {report.summary.uncertainties.map((line, idx) => (
                <li key={idx}><TimelineMarkdown text={line} ctx={ctx} sessionId={sessionId} /></li>
              ))}
            </ul>
          </Callout>
        )}

        {report.summary.progress.length > 0 && (
          <section className={css.detailCard}>
            <SectionHeader label={t('timelineReportProgress')} count={report.summary.progress.length} className={css.detailCardHeader} />
            <div className={css.detailCardBody}>
              <ul className={css.reportDetailBullets}>
                {report.summary.progress.map((line, idx) => (
                  <li key={idx}><TimelineMarkdown text={line} ctx={ctx} sessionId={sessionId} /></li>
                ))}
              </ul>
            </div>
          </section>
        )}

        {windowTasks.length > 0 && (
          <section className={css.detailCard}>
            <SectionHeader label={t('timelineWindowTasks')} count={windowTasks.length} className={css.detailCardHeader} />
            <div className={css.detailListStack}>
              {windowTasks.map(ev => (
                <ListRow
                  key={`${ev.treeId}:${ev.taskId}`}
                  titleAs="button"
                  onTitleClick={() => { onPush({ kind: 'task', tree: ev.treeId, task: ev.taskId }) }}
                  leading={(
                    <span className={treeCss.leafGlyph} data-status={ev.status} aria-hidden="true">
                      {ev.status === 'done'
                        ? <IconCheckOutlineRegular size={12} />
                        : <StateDot state={timelineDotState(ev.status)} size={6} />}
                    </span>
                  )}
                  title={ev.taskTitle}
                  meta={(
                    <>
                      <span>
                        {ev.fromProgress !== null && ev.fromProgress !== ev.toProgress
                          ? `${Math.round(ev.fromProgress * 100)}% → ${Math.round(ev.toProgress * 100)}%`
                          : `${Math.round(ev.toProgress * 100)}%`}
                      </span>
                      <IconChevronRightOutlineRegular size={12} />
                    </>
                  )}
                />
              ))}
            </div>
          </section>
        )}

        {childReports.length > 0 && (
          <div className={css.detailDisclosureCard}>
            <Disclosure summary={t('timelineChildReports')} meta={childReports.length}>
              <div className={css.detailListStack}>
                {childReports.map((child) => {
                  const span = savedPeriod(child) ?? Math.max(MINUTE_MS, child.end - child.start)
                  return (
                    <ListRow
                      key={child.id}
                      data-report-id={child.id}
                      titleAs="button"
                      onTitleClick={() => { onPush({ kind: 'report', report: child.id }) }}
                      leading={(
                        <span className={reportsCss.reportLevelBadge} data-level={Math.min(3, child.level)}>
                          {formatPeriod(span)}
                        </span>
                      )}
                      title={child.summary.progress[0] ?? '—'}
                      meta={(
                        <>
                          <span>{formatDuration(child.workMs ?? (child.end - child.start))}</span>
                          <IconChevronRightOutlineRegular size={12} />
                        </>
                      )}
                    />
                  )
                })}
              </div>
            </Disclosure>
          </div>
        )}

        <AnnotationsThread annotations={reportNotes} ctx={ctx} sessionId={sessionId} />
      </div>
    </FloatingWindow>
  )
}
