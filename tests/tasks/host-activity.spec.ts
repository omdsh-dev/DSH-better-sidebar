import type { SidebarJobView, SidebarSessionList } from '../../src/shared/context-types.ts'
/**
 * Contract of `isSessionActivityIdle` (the opt-in auto-collapse's predicate):
 * a conversation counts as settled once it has no LIVE host job and no
 * RUNNING direct subagent. The two exclusions it encodes are the point of the
 * test: a Side Chat thread is a subagent-origin child the reader is talking
 * to (not background work), and a grandchild belongs to its own parent's
 * activity, not to this session's.
 */
import { describe, expect, it } from 'vitest'
import { isSessionActivityIdle } from '../../src/client/tasks/host-activity.ts'

const ROOT = 'root'
const CHILD = 'child'

function list(
  rows: Record<string, { displayTitle: string, origin?: 'subagent', parentId?: string, running?: boolean }>,
): SidebarSessionList {
  return {
    byId: Object.fromEntries(Object.entries(rows).map(([id, row]) => [
      id,
      { id, ...row },
    ])),
  }
}

function job(status: SidebarJobView['status'], id = 'bash-1'): SidebarJobView {
  return {
    id,
    kind: 'bash',
    label: 'pnpm test',
    status,
    startedAt: 1,
  }
}

function withRunning(rows: Parameters<typeof list>[0]): SidebarSessionList {
  return list({
    [ROOT]: { displayTitle: 'Root' },
    ...rows,
  })
}

describe('isSessionActivityIdle', () => {
  it('treats a conversation with nothing running as settled', () => {
    expect(isSessionActivityIdle(list({
      [ROOT]: { displayTitle: 'Root' },
    }), ROOT)).toBe(true)
    // No job roster at all is the same as an empty one.
    expect(isSessionActivityIdle(list({
      [ROOT]: { displayTitle: 'Root' },
    }), ROOT, [])).toBe(true)
  })

  it('holds the deadline for a live job and releases it once the job settles', () => {
    const sessions = list({
      [ROOT]: { displayTitle: 'Root' },
    })
    expect(isSessionActivityIdle(sessions, ROOT, [
      job('running'),
    ])).toBe(false)
    expect(isSessionActivityIdle(sessions, ROOT, [
      job('stopping'),
    ])).toBe(false)
    expect(isSessionActivityIdle(sessions, ROOT, [
      job('completed'),
    ])).toBe(true)
    expect(isSessionActivityIdle(sessions, ROOT, [
      job('killed'),
      job('failed', 'bash-2'),
    ])).toBe(true)
  })

  it('holds the deadline for a running direct subagent and releases it once it settles', () => {
    const running = withRunning({
      [CHILD]: {
        displayTitle: 'Explore the repo',
        origin: 'subagent',
        parentId: ROOT,
        running: true,
      },
    })
    expect(isSessionActivityIdle(running, ROOT)).toBe(false)
    const settled = withRunning({
      [CHILD]: {
        displayTitle: 'Explore the repo',
        origin: 'subagent',
        parentId: ROOT,
        running: false,
      },
    })
    expect(isSessionActivityIdle(settled, ROOT)).toBe(true)
  })

  it('never counts a Side Chat thread the reader is talking to', () => {
    const sessions = withRunning({
      [CHILD]: {
        displayTitle: 'Side: what does this helper do?',
        origin: 'subagent',
        parentId: ROOT,
        running: true,
      },
    })
    expect(isSessionActivityIdle(sessions, ROOT)).toBe(true)
  })

  it('ignores another session\'s subagent, and a grandchild\'s own activity', () => {
    const other = withRunning({
      [CHILD]: {
        displayTitle: 'Explore',
        origin: 'subagent',
        parentId: 'elsewhere',
        running: true,
      },
    })
    expect(isSessionActivityIdle(other, ROOT)).toBe(true)
    const grandchild = withRunning({
      [CHILD]: {
        displayTitle: 'Deep dive',
        origin: 'subagent',
        parentId: 'deeper',
        running: true,
      },
    })
    expect(isSessionActivityIdle(grandchild, ROOT)).toBe(true)
  })

  it('ignores a running session that is not a subagent at all', () => {
    const sessions = withRunning({
      [CHILD]: { displayTitle: 'Another tab', running: true },
    })
    expect(isSessionActivityIdle(sessions, ROOT)).toBe(true)
  })
})
