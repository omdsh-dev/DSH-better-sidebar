/**
 * Whether a session's own background activity has settled: no live host job
 * and no running DIRECT subagent. A Side Chat thread is a subagent-origin
 * child but is not background work — the reader opened it as a conversation —
 * so it never holds the idle deadline.
 */
import type { SidebarJobView, SidebarSessionList } from '../../shared/context-types.ts'
import { isJobLive } from './subagent-jobs.ts'
import { isSideThreadSummary } from './subagent-lineage.ts'

export function isSessionActivityIdle(
  list: SidebarSessionList,
  sessionId: string,
  jobs: readonly SidebarJobView[] = [],
): boolean {
  if (jobs.some(isJobLive))
    return false
  return !Object.values(list.byId).some(summary =>
    summary.origin === 'subagent'
    && summary.parentId === sessionId
    && !isSideThreadSummary(summary)
    && summary.running === true)
}
