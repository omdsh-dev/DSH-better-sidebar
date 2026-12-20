import type { ReactNode } from 'react'
import type { Context, SidebarTeamTaskView } from '../../shared/context-types.ts'
import type { TeamMemberRow } from './team-projection.ts'
import {
  IconCheckOutlineRegular,
  IconEditOutlineRegular,
  IconRefreshOutlineRegular,
  IconTrashOutlineRegular,
  Input,
  MarkdownDelegateProvider,
  MarkdownText,
  Pill,
  StateDot,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import clsx from 'clsx'
/**
 * The ONE task window: view, edit and create all live here, and every task
 * surface (the board's rows, an agent node's task line, the node detail
 * popover) opens THIS component — pointer targets stay thin, the window owns
 * the behaviour.
 *
 * Shape: the plugin's shared {@link FloatingWindow} — a draggable, resizable,
 * body-portaled card with a title bar and a fixed action row, NOT a popover.
 * A task edit is a sustained interaction (a long markdown description), so it
 * gets the same lifecycle a watched job output gets: it survives clicking
 * elsewhere and only the close button or Escape ends it. Details render as
 * multi-line MARKDOWN; 编辑 switches the same window into multi-line editing,
 * and the footer keeps its actions while the body scrolls.
 * Actions: owner reassignment (Pills, CAS-immediate), edit/save, reopen or
 * complete, and a two-step delete.
 *
 * Host primitives everywhere (Button / Input / Pill / Tag / StateDot) plus the
 * plugin's own `MultilineField` (the host set ships no multi-line input) and
 * the shared `MarkdownText` renderer with the plugin's copy labels.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { markdownTextProps } from '../editor/markdown-labels.tsx'
import { useMarkdownSurface } from '../editor/use-markdown-surface.ts'
import { t } from '../locales/index.ts'
import { api } from '../shell/api.ts'
import { FloatingWindow } from '../shell/floating-window.tsx'
import { ActionButton, FactList, Field, Notice, TextArea } from '../ui/index.ts'
import css from './tasks-panels.module.css'
import { taskBlocked, taskDotState, taskStatusLabel, taskTone } from './tasks-shared.tsx'

/** The wire code of a stale-revision write (see src/team-routes.ts). */
const CONFLICT_CODE = 'team-conflict'

/** One mutation outcome: success, or a rejection the window must report. */
type MutationOutcome = { ok: true } | { ok: false, code?: string, message: string }

/**
 * The plugin's own multi-line input: the host primitive set ships no
 * textarea, so this is OUR component (token-styled, drag-exempt) and every
 * multi-line edit in the page goes through it.
 */
export function MultilineField(props: {
  value: string
  label: string
  placeholder?: string
  rows?: number
  /** Id the enclosing {@link Field}'s label points at. */
  id?: string
  onChange?: (next: string) => void
}): ReactNode {
  return (
    <TextArea
      id={props.id}
      className={css.taskTextarea}
      value={props.value}
      rows={props.rows ?? 7}
      placeholder={props.placeholder}
      aria-label={props.label}
      noDrag
      onChange={(event) => { props.onChange?.(event.target.value) }}
    />
  )
}

/** The owner picker (Pills; CAS-immediate, so it is never a draft field). */
function OwnerPicker(props: {
  members: readonly TeamMemberRow[]
  owner: string | undefined
  disabled: boolean
  onPick: (owner: string) => void
}): ReactNode {
  return (
    <div className={css.taskOwnerRow} role="group" aria-label={t('teamTaskOwner')}>
      <Pill
        className={clsx(css.taskOwnerPill, props.owner === undefined && css.taskOwnerPillActive)}
        active={props.owner === undefined}
        disabled={props.disabled}
        onClick={() => { props.onPick('') }}
      >
        {t('teamTaskUnowned')}
      </Pill>
      {props.members.map(member => (
        <Pill
          key={member.id}
          className={clsx(css.taskOwnerPill, props.owner === member.name && css.taskOwnerPillActive)}
          active={props.owner === member.name}
          disabled={props.disabled}
          onClick={() => { props.onPick(member.name) }}
        >
          {member.name}
        </Pill>
      ))}
    </div>
  )
}

/**
 * The read-only body: the owner line and the markdown description. The status
 * and the owner NAME live in the window's own head row (see `TaskWindow`); this
 * body carries the editable owner picker beside the prose it belongs to.
 *
 * The description is a markdown SURFACE like every other one the plugin draws:
 * heading slugs, in-note anchor jumps and `.md` link claiming. It renders no
 * file of its own, so a relative link target resolves against the session cwd
 * (`sessionId` is the team root the window was opened for).
 */
function TaskViewBody(props: {
  task: SidebarTeamTaskView
  teammates: readonly TeamMemberRow[]
  busy: boolean
  ctx: Context
  sessionId: string
  onReassign: (owner: string) => void
}): ReactNode {
  const { task } = props
  const surface = useMarkdownSurface({ ctx: props.ctx, sessionId: props.sessionId })
  const body = task.description.trim()
  const facts = [
    {
      key: 'owner',
      label: t('teamTaskOwner'),
      value: task.ownerName ?? t('teamTaskUnowned'),
    },
    ...(task.blockedBy.length === 0
      ? []
      : [
          {
            key: 'blocked-by',
            label: t('teamTaskBlockedBy'),
            value: task.blockedBy.join(' · '),
          },
        ]),
  ]
  return (
    <>
      <FactList className={css.taskFacts} facts={facts} />
      <div className={css.taskMarkdown} data-task-description ref={surface.surfaceRef}>
        {body === ''
          ? <Notice kind="hint" tone="inline">{t('teamTaskNoDescription')}</Notice>
          : (
              <MarkdownDelegateProvider openFile={surface.openFile}>
                <MarkdownText
                  {...markdownTextProps(surface.rewrite(body), {
                    copyLabel: t('copy'),
                    copiedLabel: t('copied'),
                    codeLabel: t('codeBlockTitle'),
                    wrapLabel: t('codeBlockWrap'),
                    unwrapLabel: t('codeBlockUnwrap'),
                  })}
                />
              </MarkdownDelegateProvider>
            )}
      </div>
      <Field className={css.taskField} label={t('teamTaskOwner')}>
        <OwnerPicker
          members={props.teammates}
          owner={task.ownerName}
          disabled={props.busy}
          onPick={props.onReassign}
        />
      </Field>
    </>
  )
}

/**
 * The editing body: subject (host Input) + description (our multi-line field).
 *
 * A BLANK subject is the form's only invalid state. Save stays disabled until
 * it is filled, so the state must also be REPORTED — otherwise clearing the
 * field greys the button with no reason given. The input carries
 * `aria-invalid` and points at the hint below it, which reuses the subject's
 * own placeholder copy (no new i18n key): it reads as the field's rule, and it
 * appears only once the reader has been in the field.
 */
function TaskEditBody(props: {
  subject: string
  description: string
  invalid: boolean
  onSubject: (next: string) => void
  onDescription: (next: string) => void
}): ReactNode {
  const subjectId = useId()
  const subjectHintId = useId()
  const descriptionId = useId()
  return (
    <div className={css.taskForm} data-window-no-drag>
      <Field
        label={t('teamTaskSubject')}
        htmlFor={subjectId}
        error={props.invalid
          ? <span id={subjectHintId}>{t('teamTaskSubjectPlaceholder')}</span>
          : undefined}
      >
        <Input
          id={subjectId}
          className={css.taskInput}
          value={props.subject}
          placeholder={t('teamTaskSubjectPlaceholder')}
          aria-label={t('teamTaskSubject')}
          aria-invalid={props.invalid ? true : undefined}
          aria-describedby={props.invalid ? subjectHintId : undefined}
          onChange={(event) => { props.onSubject(event.target.value) }}
        />
      </Field>
      <Field label={t('teamTaskDescription')} htmlFor={descriptionId}>
        <MultilineField
          id={descriptionId}
          value={props.description}
          label={t('teamTaskDescription')}
          placeholder={t('teamTaskDescriptionPlaceholder')}
          onChange={props.onDescription}
        />
      </Field>
    </div>
  )
}

export interface TaskWindowProps {
  rootId: string
  /** The task under view/edit; undefined = create mode. */
  task: SidebarTeamTaskView | undefined
  members: readonly TeamMemberRow[]
  /**
   * Client context: the description's markdown surface opens a claimed `.md`
   *  link through the plugin's own file path.
   */
  ctx: Context
  /** Where the window first appears (the row that opened it). */
  anchor?: HTMLElement | null
  /** Close the window (the caller's popover state). */
  onClose: () => void
}

/**
 * The ONE task window: the plugin's floating shell wrapping the view/edit body
 * and the action row, so reading, writing and the mutation state all stay in
 * one component.
 */
export function TaskWindow(props: TaskWindowProps): ReactNode {
  const { rootId, task, members, ctx, onClose } = props
  const creating = task === undefined
  const [editing, setEditing] = useState(creating)
  const [subject, setSubject] = useState(task?.subject ?? '')
  const [description, setDescription] = useState(task?.description ?? '')
  /** The reader has been in the subject field (see TaskEditBody's contract). */
  const [subjectTouched, setSubjectTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | undefined>(undefined)
  const [armedDelete, setArmedDelete] = useState(false)
  /**
   * Revision the draft was opened against: the projection keeps delivering
   *  new revisions while the window stays open, and saving with the live one
   *  would silently overwrite a teammate's write.
   */
  const editRevisionRef = useRef<number | undefined>(task?.revision)
  /**
   * Render-time mirror of the projection's latest revision: `mutate`'s
   *  closure captures the `task` of the render that began the save, which can
   *  be stale by the time a conflict comes back.
   */
  const latestRevisionRef = useRef<number | undefined>(task?.revision)
  latestRevisionRef.current = task?.revision
  /**
   * The revision a rejected Save submitted. The conflict response carries no
   *  revision of its own, so when the mirror has not moved past it yet the true
   *  base is the NEXT revision the projection delivers (see the effect below).
   */
  const staleFromRef = useRef<number | undefined>(undefined)

  // Re-seed the draft when the caller swaps the subject task: the projection
  // hands us fresh revisions, and unsaved text must not leak across tasks.
  // Keyed by id on purpose — a same-id revision bump must NOT clobber the
  // reader's in-flight edit (the seed rides a render-time ref so the effect
  // depends on the id alone).
  const seedRef = useRef({
    subject: task?.subject ?? '',
    description: task?.description ?? '',
    creating: task === undefined,
  })
  seedRef.current = {
    subject: task?.subject ?? '',
    description: task?.description ?? '',
    creating: task === undefined,
  }
  useEffect(() => {
    const seed = seedRef.current
    setSubject(seed.subject)
    setDescription(seed.description)
    setSubjectTouched(false)
    setEditing(seed.creating)
    // An armed "confirm delete" is the first half of a two-step aimed at THIS
    // task. Carried into the next one it makes that reader's first click the
    // delete itself.
    setArmedDelete(false)
    // A re-base mark belongs to the task that produced it.
    staleFromRef.current = undefined
  }, [task?.id])

  // A rejected Save re-bases only once the projection actually overtakes the
  // revision that was submitted: re-basing to the render-time mirror while it
  // still shows that same revision would just hand the stale value back and
  // make the next Save conflict again.
  useEffect(() => {
    const staleFrom = staleFromRef.current
    if (staleFrom === undefined || task?.revision === undefined || task.revision <= staleFrom)
      return
    editRevisionRef.current = task.revision
    staleFromRef.current = undefined
  }, [task?.revision])

  const teammates = members.filter(member => member.role === 'teammate')

  /** Run one CAS mutation with the shared busy/conflict handling. */
  const mutate = async (
    action: () => Promise<MutationOutcome>,
    options: { close?: boolean } = {},
  ): Promise<void> => {
    if (busy)
      return
    setBusy(true)
    setNote(undefined)
    try {
      const result = await action()
      if (result.ok) {
        if (options.close === true)
          onClose()
        else setEditing(false)
        // No refresh call: the board is read off the Lead Session's
        // projection, so a committed revision lands in this window's props
        // by itself.
      }
      else {
        if (result.code === CONFLICT_CODE) {
          // A stale write is rejected WITHOUT advancing the revision. Use the
          // mirror once it has overtaken the rejected one; until then the effect
          // above takes the projection's next revision. The note, the draft and
          // editing stay put (exiting would lose the draft), and the next Save
          // submits against the new base — an explicit "overwrite anyway".
          const submitted = editRevisionRef.current ?? task?.revision
          const latest = latestRevisionRef.current
          if (submitted !== undefined) {
            if (latest !== undefined && latest > submitted)
              editRevisionRef.current = latest
            else staleFromRef.current = submitted
          }
        }
        setNote(result.code === CONFLICT_CODE
          ? t('teamTaskConflict')
          : t('teamTaskError', { message: result.message }))
      }
    }
    catch (error) {
      // `writeTask` turns every WIRE failure into a result above; this arm is
      // for a programming error or a caller bug, which must not turn into an
      // unhandled rejection inside a click handler.
      setNote(t('teamTaskError', {
        message: error instanceof Error
          ? error.message
          : String(error),
      }))
    }
    finally {
      setBusy(false)
    }
  }

  /** Save the draft (create closes the window; edit returns to the view). */
  const save = (): void => {
    const nextSubject = subject.trim()
    if (nextSubject === '')
      return
    void mutate(() => (creating
      ? api.teamsTaskCreate(rootId, {
          subject: nextSubject,
          description: description.trim(),
        })
      : api.teamsTaskUpdate(rootId, {
          taskId: task.id,
          expectedRevision: editRevisionRef.current ?? task.revision,
          action: 'edit',
          subject: nextSubject,
          description: description.trim(),
        })), { close: creating })
  }

  /** Reassign the task (or return it to the unowned pool). */
  const reassign = (owner: string): void => {
    if (task === undefined || busy)
      return
    void mutate(() => api.teamsTaskUpdate(rootId, {
      taskId: task.id,
      expectedRevision: task.revision,
      action: 'reassign',
      ...(owner === ''
        ? {}
        : { owner }),
    }))
  }

  return (
    <FloatingWindow
      title={creating
        ? t('taskWindowCreate')
        : t('taskWindowDetail')}
      onClose={onClose}
      initialSize={{ width: 460, height: 360 }}
      minSize={{ width: 320, height: 240 }}
      anchor={props.anchor}
      // The description (or the editor) owns the window's slack: enlarging it
      // gives the CONTENT more room instead of leaving a gap under it.
      bodyLayout="fill"
      footer={(
        // The action row is the shell's FOOTER, so it never scrolls away from
        // the body it acts on. One state owner: `busy` and `armedDelete` are
        // the mutation state above, not a second copy.
        <div className={css.jobPopActions}>
          {editing
            ? (
                <>
                  <ActionButton
                    variant="primary"
                    size="sm"
                    disabled={busy || subject.trim() === ''}
                    onClick={save}
                  >
                    <IconCheckOutlineRegular size={12} />
                    {creating
                      ? t('teamTaskCreate')
                      : t('teamTaskSave')}
                  </ActionButton>
                  <ActionButton
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      if (creating) {
                        onClose()
                      }
                      else if (task !== undefined) {
                        setSubject(task.subject)
                        setDescription(task.description)
                        setSubjectTouched(false)
                        setEditing(false)
                      }
                    }}
                  >
                    {t('teamTaskCancel')}
                  </ActionButton>
                </>
              )
            : task === undefined
              ? null
              : (
                  <>
                    <ActionButton
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        // Draft and CAS base from the same read (see editRevisionRef),
                        // so a pending conflict re-base has nothing left to correct.
                        editRevisionRef.current = task.revision
                        staleFromRef.current = undefined
                        setSubject(task.subject)
                        setDescription(task.description)
                        setSubjectTouched(false)
                        setEditing(true)
                      }}
                    >
                      <IconEditOutlineRegular size={12} />
                      {t('teamTaskEdit')}
                    </ActionButton>
                    {/*
                  The board's state machine, in the window: pending → claim →
                  in_progress → complete → completed → reopen. 0.1.7's service
                  REJECTS `complete` on a queued task ("only an in-progress
                  task can complete"), so the primary action has to follow the
                  transition rather than promise one that cannot happen. One
                  primary per window: it is the affirmative change, so 编辑
                  stays a plain outline and 删除 keeps the danger ink.
                */}
                    {task.status === 'completed'
                      ? (
                          <ActionButton
                            variant="primary"
                            size="sm"
                            disabled={busy}
                            onClick={() => void mutate(() => api.teamsTaskUpdate(rootId, {
                              taskId: task.id,
                              expectedRevision: task.revision,
                              action: 'reopen',
                            }))}
                          >
                            <IconRefreshOutlineRegular size={12} />
                            {t('teamTaskReopen')}
                          </ActionButton>
                        )
                      : task.status === 'pending'
                        ? (
                            <ActionButton
                              variant="primary"
                              size="sm"
                              // Claiming is refused while a blocker is open
                              // (`TEAM_TASK_BLOCKED`); the Tag beside the subject
                              // already says why, so the button just says "not yet".
                              disabled={busy || taskBlocked(task)}
                              title={taskBlocked(task)
                                ? t('teamTaskBlocked')
                                : undefined}
                              onClick={() => void mutate(() => api.teamsTaskUpdate(rootId, {
                                taskId: task.id,
                                expectedRevision: task.revision,
                                action: 'claim',
                              }))}
                            >
                              <IconCheckOutlineRegular size={12} />
                              {t('teamTaskClaim')}
                            </ActionButton>
                          )
                        : (
                            <ActionButton
                              variant="primary"
                              size="sm"
                              disabled={busy}
                              onClick={() => void mutate(() => api.teamsTaskUpdate(rootId, {
                                taskId: task.id,
                                expectedRevision: task.revision,
                                action: 'complete',
                              }))}
                            >
                              <IconCheckOutlineRegular size={12} />
                              {t('teamTaskComplete')}
                            </ActionButton>
                          )}
                    <ActionButton
                      variant="outline"
                      size="sm"
                      className={clsx(css.taskDanger, armedDelete && css.taskDangerArmed)}
                      disabled={busy}
                      onClick={() => {
                        if (!armedDelete) { setArmedDelete(true); return }
                        setArmedDelete(false)
                        void mutate(() => api.teamsTaskUpdate(rootId, {
                          taskId: task.id,
                          expectedRevision: task.revision,
                          action: 'delete',
                        }), { close: true })
                      }}
                    >
                      <IconTrashOutlineRegular size={12} />
                      {armedDelete
                        ? t('teamTaskDeleteConfirm')
                        : t('teamTaskDelete')}
                    </ActionButton>
                  </>
                )}
        </div>
      )}
    >
      <div className={css.taskBody}>
        <div className={css.taskHeadRow}>
          {task !== undefined && <StateDot size={6} state={taskDotState(task)} />}
          <span className={css.taskHeadTitle} title={task?.subject ?? subject}>
            {task === undefined
              ? t('taskWindowCreate')
              : task.subject}
          </span>
          {task !== undefined && (
            <Tag tone={taskTone(task)}>{taskStatusLabel(task)}</Tag>
          )}
        </div>

        {editing || task === undefined
          ? (
              <TaskEditBody
                subject={subject}
                description={description}
                invalid={subjectTouched && subject.trim() === ''}
                onSubject={(next) => { setSubjectTouched(true); setSubject(next) }}
                onDescription={setDescription}
              />
            )
          : (
              <TaskViewBody
                task={task}
                teammates={teammates}
                busy={busy}
                ctx={ctx}
                sessionId={rootId}
                onReassign={reassign}
              />
            )}

        {note !== undefined && <Notice kind="error" className={css.taskNote}>{note}</Notice>}
      </div>
    </FloatingWindow>
  )
}
