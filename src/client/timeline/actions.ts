/**
 * Timeline write operations via the official `@deepseek-ai/dsh-timeline`
 * authenticated `/timeline` RPC channel + best-effort agent notification.
 *
 * Also builds portable `.timeline.json` checkpoints matching the host
 * `Checkpoint.fromTree` + `Checkpoint.toJson` contract (omitting `status` and
 * `done` on parent group tasks so re-import never fails validation).
 */
import type { Context } from '../../shared/context-types.ts'
import type { TimelineAnnotation, TimelineAnnotationTarget, TimelinePriority, TimelineReportSummary, TimelineStatus, TimelineTask, TimelineTree } from './model.ts'
import { t } from '../locales/index.ts'
import {
  CHECKPOINT_BYTES,

} from './model.ts'

export const TIMELINE_CHANNEL = '/timeline'
export const TIMELINE_EDIT = 'edit'

interface RpcResult {
  ok: boolean
  value?: unknown
  error?: { message?: string }
}

interface ConnectionFace {
  rpc: { call: (channel: string, method: string, payload: unknown, signal?: AbortSignal) => Promise<RpcResult> }
}

interface PromptSession {
  getSnapshot?: () => { removed?: boolean, openState?: string, running?: boolean }
  prompt?: (
    parts: { type: 'text', text: string }[],
    mode: 'steer' | 'queue',
    signal?: AbortSignal,
  ) => Promise<{ ok: boolean, error?: { message?: string } }>
}

interface UsingSessions {
  using?: <T>(
    target: string,
    options: { source: string, signal?: AbortSignal },
    operation: (reference: { ready: Promise<{ session: PromptSession }> }) => Promise<T>,
  ) => Promise<T>
}

export class TimelineEditError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TimelineEditError'
  }
}

/** Generate a `note-<16 hex chars>` id accepted by official `annotationId` schema. */
export function newAnnotationId(): string {
  const bytes = new Uint8Array(8)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  }
  else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  return `note-${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`
}

/** Generate a UUID-shaped or random request id safe in non-secure HTTP contexts. */
export function newRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  const bytes = new Uint8Array(16)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  }
  else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  bytes[6] = (bytes[6]! & 0x0F) | 0x40
  bytes[8] = (bytes[8]! & 0x3F) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function connectionOf(ctx: Context): ConnectionFace | undefined {
  return ctx.get('connection') as ConnectionFace | undefined
}

async function edit<T>(ctx: Context, payload: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const connection = connectionOf(ctx)
  if (connection === undefined)
    throw new TimelineEditError('not connected')
  let result: RpcResult
  try {
    result = await connection.rpc.call(TIMELINE_CHANNEL, TIMELINE_EDIT, payload, signal)
  }
  catch (error) {
    throw new TimelineEditError(error instanceof Error
      ? error.message
      : String(error))
  }
  if (!result.ok)
    throw new TimelineEditError(result.error?.message ?? 'edit failed')
  return result.value as T
}

async function notify(ctx: Context, sessionId: string, text: string, signal?: AbortSignal): Promise<boolean> {
  const sessions = ctx.sessions as unknown as UsingSessions
  if (sessions?.using === undefined)
    return false
  try {
    return await sessions.using(sessionId, { source: 'timelineTaskAction', signal }, async ({ ready }) => {
      const { session } = await ready
      const snap = session.getSnapshot?.()
      if (snap?.removed || (snap?.openState !== undefined && snap.openState !== 'open'))
        return false
      if (session.prompt === undefined)
        return false
      const result = await session.prompt([
        { type: 'text', text },
      ], snap?.running === true
        ? 'steer'
        : 'queue', signal)
      return result.ok
    })
  }
  catch {
    return false
  }
}

interface EditContextPreview {
  treeTitle?: string
  taskTitle?: string | null
  status?: TimelineStatus | null
  note?: string
  description?: string
  start?: string
  end?: string
  summary?: TimelineReportSummary
}

function statusCopy(status: TimelineStatus): string {
  const key = `timelineStatus${status.charAt(0).toUpperCase()}${status.slice(1)}` as
    | 'timelineStatusPending'
    | 'timelineStatusActive'
    | 'timelineStatusPaused'
    | 'timelineStatusBlocked'
    | 'timelineStatusDone'
    | 'timelineStatusRetired'
  return t(key)
}

function messageContext(
  annotation: TimelineAnnotation,
  rawContext: unknown,
  fallbackTree?: TimelineTree,
  fallbackTaskTitle?: string,
): string {
  const data = (typeof rawContext === 'object' && rawContext !== null
    ? rawContext
    : {}) as EditContextPreview
  const target = annotation.target
  const lines: string[] = []
  if (target.kind === 'report') {
    const period = data.start && data.end
      ? `${data.start} – ${data.end} (${target.report})`
      : target.report
    lines.push(`${t('timelineRollup')}: ${period}`)
    if (data.summary !== undefined) {
      if (data.summary.progress.length > 0)
        lines.push(`${t('timelineProgress')}: ${data.summary.progress.join(' ')}`)
      if (data.summary.uncertainties.length > 0) {
        lines.push(`${t('timelineUncertainties')}: ${data.summary.uncertainties.join(' ')}`)
      }
      if (data.summary.userActions.length > 0) {
        lines.push(`${t('timelineUserActions')}: ${data.summary.userActions.join(' ')}`)
      }
    }
  }
  else {
    if (target.kind === 'task') {
      const taskLabel = data.taskTitle || fallbackTaskTitle
      const taskText = taskLabel
        ? `${taskLabel} (${target.task})`
        : target.task
      lines.push(`${t('timelineTaskTarget')}: ${taskText}${data.status
        ? ` · ${statusCopy(data.status)}`
        : ''}`)
    }
    const treeTitle = data.treeTitle || fallbackTree?.title
    lines.push(`${t('timelinePlanTarget')}: ${treeTitle
      ? `${treeTitle} (${target.tree})`
      : target.tree}`)
    const note = data.note || data.description
    if (note) {
      lines.push(`${note.length > 200
        ? `${note.slice(0, 200)}…`
        : note}`)
    }
  }
  lines.push(`${t('timelineDiscussionRef')}: ${annotation.id}`)
  return lines.join('\n')
}

export interface SaveAnnotationInput {
  id?: string
  target: TimelineAnnotationTarget
  text: string
  tree?: TimelineTree
  taskTitle?: string
}

/** Save one discussion note and notify the agent (best-effort). */
export async function saveAnnotation(
  ctx: Context,
  sessionId: string,
  input: SaveAnnotationInput,
  signal?: AbortSignal,
): Promise<{ annotation: TimelineAnnotation, notified: boolean }> {
  const id = input.id ?? newAnnotationId()
  const result = await edit<{ action: string, annotation: TimelineAnnotation, context?: unknown }>(ctx, {
    action: 'annotate',
    sessionId,
    target: input.target,
    id,
    text: input.text.trim(),
  }, signal)
  if (result.action !== 'annotate')
    throw new TimelineEditError('Invalid Timeline annotation response')
  if (result.annotation.reply !== null)
    return { annotation: result.annotation, notified: true }
  const notified = await notify(ctx, sessionId, [
    `${t('timelineTitle')} · ${t('timelineAnnotations')}`,
    messageContext(result.annotation, result.context, input.tree, input.taskTitle),
    t('timelineAnnotationRequestPrompt'),
    `${t('timelineDiscussionMessage')}:\n${result.annotation.text}`,
  ].join('\n\n'), signal)
  return { annotation: result.annotation, notified }
}

export interface ControlRequestInput {
  action: 'pause' | 'resume'
  tree: Pick<TimelineTree, 'id' | 'title'> & Partial<TimelineTree>
  task?: Pick<TimelineTask, 'id' | 'title'>
}

/** Send a pause or resume request for a whole plan or a single task/branch. */
export async function requestControl(
  ctx: Context,
  sessionId: string,
  input: ControlRequestInput,
  signal?: AbortSignal,
): Promise<{ annotation: TimelineAnnotation, notified: boolean }> {
  const id = newAnnotationId()
  const text = t(input.action === 'resume'
    ? 'timelineResumeRequest'
    : 'timelinePauseRequest')
  const target: TimelineAnnotationTarget = input.task === undefined
    ? { kind: 'tree', tree: input.tree.id }
    : { kind: 'task', tree: input.tree.id, task: input.task.id }
  const result = await edit<{ action: string, annotation: TimelineAnnotation, dispatch: boolean, context?: unknown }>(
    ctx,
    {
      action: 'control',
      sessionId,
      target,
      id,
      intent: input.action,
      text,
    },
    signal,
  )
  if (result.action !== 'control')
    throw new TimelineEditError('Invalid Timeline control response')
  if (!result.dispatch)
    return { annotation: result.annotation, notified: true }
  const notified = await notify(ctx, sessionId, [
    `${t('timelineTitle')} · ${t('timelineTaskControls')}`,
    messageContext(result.annotation, result.context, input.tree as TimelineTree, input.task?.title),
    `${result.annotation.text}\n${t('timelineControlReplyPrompt')}`,
  ].join('\n\n'), signal)
  try {
    await edit(ctx, {
      action: 'delivery',
      sessionId,
      id: result.annotation.id,
      delivery: notified ? 'accepted' : 'unknown',
    }, signal)
  }
  catch {
    // Delivery tracking is bookkeeping; the saved control request stands.
  }
  return { annotation: result.annotation, notified }
}

/** Update or clear a task's user priority (`P0`–`P3` or `null`). */
export async function setPriority(
  ctx: Context,
  sessionId: string,
  tree: string,
  task: string,
  priority: TimelinePriority | null,
  signal?: AbortSignal,
): Promise<void> {
  const result = await edit<{ action: string }>(ctx, {
    action: 'priority',
    sessionId,
    tree,
    task,
    priority,
  }, signal)
  if (result.action !== 'priority')
    throw new TimelineEditError('Invalid Timeline priority response')
}

/** Remove one task tree and its tree/task discussions from the session. */
export async function removeTree(
  ctx: Context,
  sessionId: string,
  tree: string,
  signal?: AbortSignal,
): Promise<{ removed: boolean, notified: boolean, draft: boolean }> {
  const result = await edit<{ action: string, removed: boolean, notified: boolean, draft?: boolean }>(ctx, {
    action: 'remove',
    sessionId,
    tree,
  }, signal)
  if (result.action !== 'remove')
    throw new TimelineEditError('Invalid Timeline removal response')
  return { removed: result.removed, notified: result.notified, draft: result.draft === true }
}

export interface ImportTreeInput {
  id: string
  content: string
  copy?: boolean
  continue?: boolean
}

/** Import a `.timeline.json` checkpoint into the current session. */
export async function importTree(
  ctx: Context,
  sessionId: string,
  input: ImportTreeInput,
  signal?: AbortSignal,
): Promise<{ tree: string, reused: boolean, notified: boolean }> {
  if (new TextEncoder().encode(input.content).byteLength > CHECKPOINT_BYTES) {
    throw new TimelineEditError('Timeline checkpoint exceeds 2 MiB')
  }
  const result = await edit<{ action: string, tree: string, reused: boolean, notified: boolean }>(ctx, {
    action: 'import',
    sessionId,
    id: input.id,
    content: input.content,
    copy: input.copy === true,
    continue: input.continue === true,
  }, signal)
  if (result.action !== 'import')
    throw new TimelineEditError('Invalid Timeline import response')
  return { tree: result.tree, reused: result.reused, notified: result.notified }
}

/**
 * Build a portable `.timeline.json` checkpoint matching `@deepseek-ai/dsh-timeline`'s
 * `Checkpoint.fromTree` + `Checkpoint.toJson` contract:
 * - parent/group tasks MUST omit `status` and `done` (groups derive both from leaves)
 * - includes non-control tree/task discussions (`discussions`)
 * - omits default values (`status: 'pending'`, `done: [0, 1]`, `weight: 1`, empty strings, `null` priority)
 */
export function buildCheckpointJson(
  tree: TimelineTree,
  annotations: readonly TimelineAnnotation[],
  now: number,
  sessionId: string,
): Record<string, unknown> {
  const done = tree.tasks.every(task => task.status === 'done' || task.status === 'retired')
  const lastUpdated = Math.max(tree.createdAt, ...tree.tasks.map(task => task.updatedAt))
  const end = done ? lastUpdated : now
  const elapsedMs = Math.max(0, end - tree.createdAt)
  const parents = new Set(
    tree.tasks.filter(task => task.status !== 'retired' && task.parent !== null).map(task => task.parent!),
  )
  const discussions = annotations
    .filter(note => note.control === undefined && note.target.kind !== 'report' && note.target.tree === tree.id)
    .map(note => ({
      ...(note.target.kind === 'task'
        ? { task: note.target.task }
        : {}),
      text: note.text,
      createdAt: note.createdAt,
      ...(note.reply === null
        ? {}
        : { reply: note.reply }),
    }))
  return {
    format: 'dsh-timeline-tree',
    version: 1,
    title: tree.title,
    ...(tree.description
      ? { description: tree.description }
      : {}),
    ...(elapsedMs > 0
      ? { elapsedMs }
      : {}),
    tasks: tree.tasks.map(task => ({
      id: task.id,
      title: task.title,
      ...(task.parent === null
        ? {}
        : { parent: task.parent }),
      ...(task.description
        ? { description: task.description }
        : {}),
      ...(parents.has(task.id) || task.status === 'pending'
        ? {}
        : { status: task.status }),
      ...(parents.has(task.id) || (task.done[0] === 0 && task.done[1] === 1)
        ? {}
        : { done: task.done }),
      ...(task.timeShare === 1
        ? {}
        : { weight: task.timeShare }),
      ...(task.note
        ? { note: task.note }
        : {}),
      ...(task.details
        ? { details: task.details }
        : {}),
      ...(task.priority === null
        ? {}
        : { priority: task.priority }),
      ...(task.history.length === 0
        ? {}
        : { history: task.history }),
    })),
    ...(discussions.length > 0
      ? { discussions }
      : {}),
    metadata: {
      plugin: '@deepseek-ai/dsh-timeline',
      exportedAt: new Date(now).toISOString(),
      sourceSessionId: sessionId,
      sourceTreeId: tree.id,
      treeCreatedAt: new Date(tree.createdAt).toISOString(),
      lastTaskUpdatedAt: new Date(lastUpdated).toISOString(),
    },
  }
}

function safeFileName(title: string): string {
  const flat = [...title].map(char => (char.charCodeAt(0) < 32
    ? '-'
    : char)).join('')
  return flat.replace(/[<>:"/\\|?*]/g, '-').slice(0, 80) || 'timeline'
}

/** Export one task tree and its discussions as a `.timeline.json` download. */
export function exportTree(
  tree: TimelineTree,
  annotations: readonly TimelineAnnotation[],
  sessionId: string,
): void {
  const text = `${JSON.stringify(buildCheckpointJson(tree, annotations, Date.now(), sessionId), null, 2)}\n`
  if (new TextEncoder().encode(text).byteLength > CHECKPOINT_BYTES) {
    throw new TimelineEditError('Timeline checkpoint exceeds 2 MiB')
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  try {
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${safeFileName(tree.title)}.timeline.json`
    anchor.click()
  }
  finally {
    URL.revokeObjectURL(url)
  }
}
