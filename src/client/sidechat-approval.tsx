import { useCallback, useId, useState, useSyncExternalStore } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { Context, SidebarHistoryEntry, SidebarLocaleService } from '../context-types.ts'
import { t } from './locales.ts'
import { parseArgsObject } from './sidechat-transcript.ts'
import css from './SideChatView.module.css'

type Decision = 'allowed-once' | 'rejected'

/** The read-only approval face published by DSH's scoped UI waterfall. */
interface PendingApproval {
  readonly kind: 'approval'
  readonly key: string
  readonly sessionId: string
  readonly toolName: string
  readonly callId?: string
  readonly reason?: string
  readonly displayReason?: { readonly en: string; readonly [locale: string]: string }
  readonly answerable: boolean
  answer(outcome: Decision): Promise<void>
}

interface HostInteractions {
  getSnapshot(): ReadonlyMap<string, PendingApproval | { readonly kind: string }>
  subscribe(listener: () => void): () => void
}

interface ApprovalLocale {
  bind(namespace: 'approval'): (key: 'escalation' | 'allowOnce' | 'reject', params?: { toolName: string }) => string
  resolveText(text: NonNullable<PendingApproval['displayReason']>): string
}

function approvalOf(source: HostInteractions | undefined, threadId: string | undefined): PendingApproval | undefined {
  if (threadId === undefined) return undefined
  const pending = source?.getSnapshot().get(threadId)
  return pending?.kind === 'approval'
    && 'sessionId' in pending
    && pending.sessionId === threadId
    && typeof pending.answer === 'function'
    ? pending : undefined
}

/** Observe only this visible side thread's host-owned approval. */
export function useSidechatApproval(ctx: Context, threadId: string | undefined) {
  const source = threadId === undefined ? undefined
    : (ctx.get('uiSession') as { pendingInteractions?: HostInteractions } | undefined)?.pendingInteractions
  const subscribe = useCallback((listener: () => void) => source?.subscribe(listener) ?? (() => {}), [source])
  const read = useCallback(() => approvalOf(source, threadId), [source, threadId])
  return { approval: useSyncExternalStore(subscribe, read), read }
}

/** Answer the existing request, without opening or retargeting a host session. */
export function SidechatApproval({ ctx, approval, read, history }: {
  ctx: Context
  approval: PendingApproval
  read: () => PendingApproval | undefined
  history: readonly SidebarHistoryEntry[]
}) {
  const titleId = useId()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string>()
  // The host's UI approval plugin registers this namespace before it
  // publishes an approval. This keeps the decision labels consistent.
  const locale = ctx.get('locale') as SidebarLocaleService & ApprovalLocale
  const copy = locale.bind('approval')
  const title = copy('escalation', { toolName: approval.toolName })
  const reason = approval.displayReason === undefined ? approval.reason : locale.resolveText(approval.displayReason)
  // The PTC start carries the command while its subcall is still waiting
  // for approval. Its settlement event arrives after the decision.
  const callId = approval.callId
  const call = callId === undefined ? undefined : history.find(({ event }) =>
    (event.type === 'tool/call' && event.data.callId === callId)
    || (event.type === 'tool/ptc-dispatch-start' && event.data.subCallId === callId))
  const rawArgs = call?.event.data.arguments
  const args = typeof rawArgs === 'string' ? parseArgsObject(rawArgs) : rawArgs
  const command = args !== null && typeof args === 'object' && 'command' in args ? args.command : undefined

  const answer = async (decision: Decision): Promise<void> => {
    if (read() !== approval || !approval.answerable || submitting) return
    setSubmitting(true)
    setError(undefined)
    try {
      await approval.answer(decision)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSubmitting(false)
    }
  }

  const disabled = submitting || !approval.answerable
  return (
    <div className={css.sidechatApproval} data-sidechat-approval="" role="group" aria-labelledby={titleId}>
      <strong id={titleId}>{title}</strong>
      {reason !== undefined && <div>{reason}</div>}
      {typeof command === 'string' && command !== '' && <code>{command}</code>}
      <div className={css.sidechatApprovalActions}>
        <Button type="button" variant="outline" disabled={disabled} onClick={() => void answer('rejected')}>{copy('reject')}</Button>
        <Button type="button" variant="primary" disabled={disabled} onClick={() => void answer('allowed-once')}>{copy('allowOnce')}</Button>
      </div>
      {error !== undefined && <div role="alert" className={css.sidechatError}>{t('sideChatError', { message: error })}</div>}
    </div>
  )
}
