import type { StateDotState } from '@deepseek-ai/dsh-client-ui-primitives/client'
/**
 * Shared presentation bits of the Tasks page's two modes (graph + tree):
 * the state dot, the agent/workflow/task GLYPHS (host primitive icons — the
 * page draws no glyphs of its own), the short mono meta line, the node task
 * line, and the iconified live activity row ("activity glyph + wording").
 *
 * Card content contract (the page's answer to "everything is ellipsized"):
 *   line 1  state dot + agent icon + name   (11px semibold, one line)
 *   line 2  mode/model · activity           (9px mono, one line)
 *   line 3  live activity line              (running nodes only)
 *   line 4  owned shared task               (team members only)
 * Everything else lives in the popovers.
 *
 * {@link activityLine} is the ONE rule that resolves a node's merged activity
 * wording: the card's bottom bar and the node detail popover both read it, so
 * the two surfaces can never disagree about what a node is doing.
 */
import type { ReactNode } from 'react'
import type { SidebarChildLiveView } from '../../shared/context-types.ts'
import type { CopyKey } from '../locales/index.ts'
import type {
  TasksAgentNode,
  TasksFoldNode,
  TasksNodeState,
  TasksNodeTask,
  TasksWorkflowNode,
} from './tasks-model.ts'
import {
  IconAgentPresetOutlineRegular,
  IconBranchOutlineRegular,
  IconChecklistOutlineRegular,
  IconUserOutlineRegular,

} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { t } from '../locales/index.ts'
import { activityGlyph } from './activity-icons.tsx'
import { doneActivityTitle, liveActivityLabel } from './process-labels.ts'
import css from './task-card.module.css'

/** Preview cap of one tool-call argument line. */
const ARGS_PREVIEW = 48
/** Preview cap of one text line. */
const TEXT_PREVIEW = 72

/** The host StateDot semantic of a node display state. */
export function nodeDotState(state: TasksNodeState): StateDotState {
  switch (state) {
    case 'running': return 'ongoing'
    case 'idle': return 'idle'
    case 'done': return 'done'
    case 'error': return 'error'
  }
}

/** The short state word of a node (the meta line's second token). */
export function stateLabel(state: TasksNodeState): string {
  const key: CopyKey = state === 'running'
    ? 'tasksStateRunning'
    : state === 'idle'
      ? 'subagentInactive'
      : state === 'error'
        ? 'tasksStateError'
        : 'tasksStateDone'
  return t(key)
}

/**
 * The merged activity line of one agent node — the ONE rule both surfaces
 * read (the card's bottom bar and the node detail popover).
 *
 * - a RUNNING node shows the host's own live wording for its newest range
 *   ("正在读取文件 · main.ts"), which is what the main conversation shows for
 *   the same work;
 * - a settled one shows the same summary in its completed form (the host's
 *   `done.*` phrasing) — running wording on a finished node would claim it is
 *   analysing something it already answered;
 * - a node the live channel carries NO summary for answers undefined, and the
 *   callers fall back to the state word. That case must stay distinguishable:
 *   the host's `thinking` wording is what a range with nothing dispatched
 *   reads as, not what "we know nothing about this node" reads as.
 */
export function activityLine(node: TasksAgentNode): string | undefined {
  const summary = node.live?.summary
  if (summary === undefined)
    return undefined
  return node.state === 'running'
    ? liveActivityLabel(summary)
    : doneActivityTitle(summary)
}

/**
 * The two facts every task display rule reads. Deliberately NARROWER than
 * either carrier (`TasksNodeTask` on the graph, `SidebarTeamTaskView` in the
 * board and the task window) so one rule serves all of them — the window sees
 * a `deleted` status the graph never draws, and only the shared rule needs to
 * know that a deleted task is not "blocked".
 */
export interface TaskStatusFacts {
  status: 'pending' | 'in_progress' | 'completed' | 'deleted'
  ready: boolean
}

/** The task status label key. */
export function taskStatusKey(status: TaskStatusFacts['status']): CopyKey {
  switch (status) {
    case 'pending': return 'teamTaskPending'
    case 'in_progress': return 'teamTaskInProgress'
    case 'completed': return 'teamTaskCompleted'
    case 'deleted': return 'teamTaskDeleted'
  }
}

/**
 * Whether a shared task is HELD UP by its blockers.
 *
 * The service's `ready` flag means exactly one thing: "a pending task whose
 * every blocker completed, so it can be CLAIMED". It is therefore false for
 * every task that is not queued — which makes `!ready` the wrong test for
 * "blocked": a claimed task (in_progress) and a finished one both report
 * `ready: false`, and reading the flag alone labelled a task that is actively
 * being worked on as 阻塞 (reproduced on the real board: claiming a task made
 * its Tag flip from 待办 to 阻塞).
 */
export function taskBlocked(task: TaskStatusFacts): boolean {
  return task.status === 'pending' && !task.ready
}

/** The status word of a task row: its own status, or 阻塞 when held up. */
export function taskStatusLabel(task: TaskStatusFacts): string {
  return t(taskBlocked(task)
    ? 'teamTaskBlocked'
    : taskStatusKey(task.status))
}

/** The tone of a task's status Tag (or dot) — the same three-way rule. */
export function taskTone(task: TaskStatusFacts): 'success' | 'info' | 'warning' {
  if (task.status === 'completed')
    return 'success'
  return taskBlocked(task)
    ? 'warning'
    : 'info'
}

/** The host StateDot semantic of a task row/line. */
export function taskDotState(task: TaskStatusFacts): StateDotState {
  if (task.status === 'completed')
    return 'done'
  return taskBlocked(task)
    ? 'warning'
    : 'ongoing'
}

/** First `limit` characters with an ellipsis when truncated. */
export function preview(text: string, limit: number = ARGS_PREVIEW): string {
  return text.length > limit
    ? `${text.slice(0, limit)}…`
    : text
}

/** Collapse whitespace for single-line previews. */
export function flatten(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** The host icon of one agent node (the lead and plain children share one). */
export function AgentGlyph(props: { node: TasksAgentNode, size?: number }): ReactNode {
  const size = props.size ?? 11
  if (props.node.team?.role === 'teammate')
    return <IconUserOutlineRegular size={size} />
  return <IconAgentPresetOutlineRegular size={size} />
}

/** The workflow-run glyph. */
export function WorkflowGlyph(props: { size?: number }): ReactNode {
  return <IconBranchOutlineRegular size={props.size ?? 11} />
}

/** The fold aggregate glyph. */
export function FoldGlyph(props: { size?: number }): ReactNode {
  return <IconChecklistOutlineRegular size={props.size ?? 11} />
}

/**
 * The mode word of one catalog row, or undefined when it names no mode. DSH
 * 0.1.7 added `unknown` (a child the host's catalog fold kept without a
 * readable descriptor): it claims NEITHER mode, so the segment is omitted
 * rather than mislabelled.
 */
export function modeLabel(mode: TasksAgentNode['mode']): string | undefined {
  switch (mode) {
    case 'one-shot': return t('subagentModeOneShot')
    case 'continuable': return t('subagentModeContinuable')
    case 'external':
    case 'unknown':
    case undefined: return undefined
  }
}

/**
 * The mono meta line of an agent card — at most two short tokens:
 * - the topology root: 主代理 · 状态
 * - any other agent: 模式 · 状态 (a teammate without a catalog mode falls back
 *   to its team role, the one durable identity the roster still carries — the
 *   `agentTeam` projection has no model field to print, see team-projection.ts)
 */
export function agentMeta(node: TasksAgentNode): string {
  const state = stateLabel(node.state)
  if (node.parentId === undefined)
    return `${t('subagentMainAgent')} · ${state}`
  const mode = modeLabel(node.mode)
  if (mode !== undefined)
    return `${mode} · ${state}`
  const fallback = node.team === undefined
    ? undefined
    : teamRoleLabel(node.team)
  return fallback === undefined
    ? state
    : `${fallback} · ${state}`
}

/** The short card label and full route of the recorded model. */
export function agentModelLabels(node: TasksAgentNode): { label: string, route: string } | undefined {
  if (node.model === undefined)
    return undefined
  const { provider, model, reasoningEffort } = node.model
  const label = reasoningEffort === undefined
    ? model
    : `${model} (${reasoningEffort})`
  return { label, route: `${provider}/${label}` }
}

/** Include the full model route in the node's accessible name. */
export function agentAccessibleLabel(node: TasksAgentNode): string {
  const identity = `${node.label} ${agentMeta(node)}`
  const model = agentModelLabels(node)
  return model === undefined
    ? identity
    : `${identity} · ${t('tasksNodeModel')} ${model.route}`
}

/**
 * The identity CHIP of an agent card: the word that rides BESIDE the kind badge
 * (一次性 / 可持续), or the one team state the badge cannot express (准备中 /
 * 出错).
 *
 * It is a chip and not a line of its own because the mode is the same word on
 * every card of its kind: as a mono meta line it cost a 16px row to repeat
 * itself, and the reader's report was exactly "模型一次性的子代理一直显示一次性".
 * A plain teammate answers undefined — the badge already reads 成员 — and the
 * root answers undefined too (its badge reads 主代理).
 *
 * The state stays out of it: the card's bottom bar carries it (its dot, and its
 * word whenever no activity line takes that place), and the accessible name
 * keeps {@link agentMeta} with the state included, because a screen reader
 * never sees the bar's dot.
 */
export function agentChip(node: TasksAgentNode): string | undefined {
  if (node.parentId === undefined)
    return undefined
  const mode = modeLabel(node.mode)
  if (mode !== undefined)
    return mode
  return undefined
}

/** The roster row's own identity word (the fallback for a modelless teammate). */
function teamRoleLabel(team: NonNullable<TasksAgentNode['team']>): string | undefined {
  if (team.role === 'lead')
    return undefined
  return t('tasksKindTeammate')
}

/** The mono meta line of a workflow run card: status · member tally. */
export function workflowMeta(node: TasksWorkflowNode): string {
  const { run } = node
  let done = 0
  let total = 0
  for (const phase of run.phases) {
    for (const member of phase.members) {
      total += 1
      if (member.outcome !== undefined)
        done += 1
    }
  }
  return `${t(workflowStatusKey(run.status))} · ${t('workflowMembers', { done, total })}`
}

/** The workflow run status label key. */
export function workflowStatusKey(status: TasksWorkflowNode['run']['status']): CopyKey {
  switch (status) {
    case 'running': return 'workflowRunning'
    case 'completed': return 'workflowCompleted'
    case 'cancelled': return 'workflowCancelled'
    case 'failed': return 'workflowFailed'
  }
}

/** The task a node surfaces first: in-progress, else pending, else the last. */
export function primaryTask(tasks: readonly TasksNodeTask[]): TasksNodeTask | undefined {
  return tasks.find(task => task.status === 'in_progress')
    ?? tasks.find(task => task.status === 'pending')
    ?? tasks[tasks.length - 1]
}

/**
 * The node's shared-task line: an icon, the primary task's subject, its
 * status word, and a `+N` tail when the agent owns more. Renders nothing
 * without tasks, so non-team nodes keep the three-line shape.
 */
export function TaskLine(props: {
  tasks: readonly TasksNodeTask[] | undefined
  onOpenTask: (taskId: string, anchor: HTMLElement) => void
}): ReactNode {
  const tasks = props.tasks ?? []
  const primary = primaryTask(tasks)
  if (primary === undefined)
    return null
  return (
    <span
      role="button"
      tabIndex={0}
      className={css.taskLine}
      title={tasks.map(task => `${task.subject}（${taskStatusLabel(task)}）`).join('\n')}
      onClick={(event) => {
        event.stopPropagation()
        props.onOpenTask(primary.id, event.currentTarget)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ')
          return
        event.preventDefault()
        event.stopPropagation()
        props.onOpenTask(primary.id, event.currentTarget)
      }}
    >
      <span className={css.taskGlyph} aria-hidden="true"><IconChecklistOutlineRegular size={9} /></span>
      <span className={css.taskSubject}>{primary.subject}</span>
      <span className={css.taskState}>{taskStatusLabel(primary)}</span>
      {tasks.length > 1 && <span className={css.taskMore}>{`+${tasks.length - 1}`}</span>}
    </span>
  )
}

/**
 * The live activity row of a RUNNING agent: the merged process summary the
 * main conversation would show for the child's newest range (category wording
 * + the running call's detail), plus the flattened last text line underneath.
 * A running node with neither reads as thinking.
 *
 * The glyph follows the summary's own CATEGORY (the host's `ProcessActivity`),
 * so "正在读取文件" is prefixed by the read family and "正在运行命令" by the
 * command one — one fixed glyph made every row claim to be a shell command.
 */
export function LiveLine(props: { live: SidebarChildLiveView | undefined }): ReactNode {
  const { live } = props
  const activity = liveActivityLabel(live?.summary)
  if (activity === undefined && live?.text === undefined) {
    return <span className={css.nodeMeta}>{t('subagentThinking')}</span>
  }
  return (
    <>
      {activity !== undefined && (
        <span className={css.live}>
          <span className={css.liveGlyph} aria-hidden="true">
            {activityGlyph(live?.summary?.running)(9)}
          </span>
          <span className={css.liveTool} title={activity}>{activity}</span>
        </span>
      )}
      {live?.text !== undefined && (
        <span className={css.liveText}>{preview(flatten(live.text), TEXT_PREVIEW)}</span>
      )}
    </>
  )
}

/**
 * The fold aggregate's name line: two label previews, plus `+N` when the group
 * holds more.
 *
 * A roster aggregate can swallow dozens of members, and the card has one line
 * for them. Naming two and saying how many are left over is what keeps that
 * line honest at any size — the exact `+N` the team task line already uses,
 * not a second convention. The group's total is also on the badge, so `+N` is
 * a tail, never the only count.
 *
 * @param previews - member labels, in page order (see {@link TasksFoldNode.previews}).
 * @param count - how many members the group holds in total.
 */
export function foldPreviews(previews: readonly string[], count: number): string {
  const tail = count > previews.length
    ? ` +${count - previews.length}`
    : ''
  return `${previews.join(' / ')}${tail}`
}

/**
 * The fold aggregate's failures, as its own line: `出错 N`, or undefined when
 * the group has none. The `done` row's bottom bar prints exactly this and
 * nothing else, because the badge above it already carries the count
 * (`✓ N 已完成`) — the same number twice on a 190px card was one of them
 * saying it again.
 */
export function foldErrorTally(node: TasksFoldNode): string | undefined {
  return node.errorCount > 0
    ? `${t('tasksStateError')} ${node.errorCount}`
    : undefined
}

/**
 * The fold aggregate's full tally (its accessible name and tooltip).
 *
 * The two groups read differently on purpose. The `done` row counts its
 * finished members and calls out failures beside them (`✓ 4 已完成 · 出错 1`
 * — a row of nothing but failures is `出错 N`), because "✓ N 已完成" alone
 * would quietly include them. The `idle` row says what the members are doing
 * now: nothing (`N 待命`), which is why they were swept away.
 *
 * The VISIBLE surfaces split this differently: the graph card's badge carries
 * the count and its bar carries {@link foldErrorTally}, so the tally's count
 * half is printed once. This full string stays the accessible name — a screen
 * reader never sees the badge.
 */
export function foldTally(node: TasksFoldNode): string {
  if (node.foldKind === 'idle')
    return t('tasksFoldIdle', { count: node.count })
  const parts: string[] = []
  if (node.doneCount > 0)
    parts.push(t('tasksFoldCompleted', { count: node.doneCount }))
  const errors = foldErrorTally(node)
  if (errors !== undefined)
    parts.push(errors)
  return parts.join(' · ')
}
