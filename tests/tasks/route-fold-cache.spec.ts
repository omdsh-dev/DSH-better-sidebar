import type {
  Context,
  SidebarSessionEvent,
  SidebarSubagentDescendantEntry,
  SidebarSubagentsService,
} from '../../src/shared/context-types.ts'
/**
 * Cache invariants for the two host routes polled by the Tasks page:
 * 'subagents.live' and 'workflows.list'.
 *
 * Both routes keep a per-session fold between polls. These cases pin the cache
 * key: an unchanged poll must not re-fold, while an appended event, a catalog
 * activity flip or a live-mirror update must invalidate the entry and change
 * the answer. An empty session must also start reporting as soon as its first
 * event arrives.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSubagentLiveApi } from '../../src/host/routes/subagent-live-route.ts'
import { buildWorkflowsApi } from '../../src/host/routes/workflow-routes.ts'
import { foldProcess } from '../../src/shared/process-activity.ts'
import { foldWorkflowRuns } from '../../src/shared/workflow-runs.ts'

vi.mock('../../src/shared/process-activity.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/shared/process-activity.ts')>()
  return {
    ...actual,
    foldProcess: vi.fn(actual.foldProcess),
  }
})

vi.mock('../../src/shared/workflow-runs.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/shared/workflow-runs.ts')>()
  return {
    ...actual,
    foldWorkflowRuns: vi.fn(actual.foldWorkflowRuns),
  }
})

const foldProcessMock = vi.mocked(foldProcess)
const foldWorkflowRunsMock = vi.mocked(foldWorkflowRuns)

beforeEach(() => {
  vi.clearAllMocks()
})

function session(events: readonly SidebarSessionEvent[]) {
  return {
    header: { cwd: '/p' },
    snapshotEvents: () => events,
  }
}

function child(id: string, activity: 'running' | 'inactive'): SidebarSubagentDescendantEntry {
  return {
    kind: 'child',
    id,
    activity,
    hasChildren: false,
    mode: 'one-shot',
    parentId: 'root',
    depth: 1,
  }
}

function reply(text: string, seq: number): SidebarSessionEvent {
  return {
    type: 'assistant/message',
    seq,
    time: seq,
    data: {
      message: {
        content: [
          { type: 'text', text },
        ],
      },
    },
  }
}

function call(callId: string, name: string, args: string, seq: number): SidebarSessionEvent {
  return {
    type: 'tool/call',
    seq,
    time: seq,
    data: { callId, name, arguments: args },
  }
}

function workflowEvent(seq: number, type: string, data: Record<string, unknown>): SidebarSessionEvent {
  return { type, seq, time: seq, data }
}

describe('tasks route fold cache', () => {
  it('subagents.live caches an unchanged child but invalidates on activity and log changes', async () => {
    const store = new Map<string, SidebarSessionEvent[]>([
      [
        'root',
        [
          reply('root ready', 1),
        ],
      ],
      [
        'child',
        [
          call('c1', 'bash', '{"command":"ls"}', 1),
        ],
      ],
    ])
    let descendants: SidebarSubagentDescendantEntry[] = [
      child('child', 'running'),
    ]
    const subagents: SidebarSubagentsService = {
      listDescendants: vi.fn(async () => descendants),
    }
    const ctx = {
      sessions: {
        get: (id: string) => {
          const events = store.get(id); return events === undefined
            ? undefined
            : session(events)
        },
      },
      get: (key: string) => (key === 'subagents'
        ? subagents
        : undefined),
    } as unknown as Context
    const api = buildSubagentLiveApi(ctx)

    const first = await api.live({ rootSessionId: 'root' })
    expect(first.live.child?.summary?.running).toBe('commands')
    expect(foldProcessMock).toHaveBeenCalledTimes(2)

    // Steady state: both sessions hit the cache, so nothing is re-folded.
    const second = await api.live({ rootSessionId: 'root' })
    expect(second).toEqual(first)
    expect(foldProcessMock).toHaveBeenCalledTimes(2)

    // The catalog flag alone invalidates the child's fold (the log is unchanged).
    descendants = [
      child('child', 'inactive'),
    ]
    const third = await api.live({ rootSessionId: 'root' })
    expect(third.live.child).toMatchObject({
      running: false,
      lastEventTime: 1,
      summary: {
        counts: [
          { kind: 'commands', count: 1 },
        ],
        runningDetail: '',
      },
    })
    expect(third.live.child?.summary?.running).toBeUndefined()
    expect(foldProcessMock).toHaveBeenCalledTimes(3)

    // Appending events invalidates only the child; the root stays cached.
    store.get('child')!.push(
      {
        type: 'tool/result',
        seq: 2,
        time: 2,
        data: { callId: 'c1' },
      },
      reply('done', 3),
    )
    const fourth = await api.live({ rootSessionId: 'root' })
    expect(fourth.live.child?.text).toBe('done')
    expect(foldProcessMock).toHaveBeenCalledTimes(4)
  })

  it('workflows.list caches per-session runs and invalidates when a stored log grows', async () => {
    const store = new Map<string, SidebarSessionEvent[]>([
      [
        'root',
        [
          workflowEvent(1, 'tool-workflow/run-start', { runId: 'root-run', name: 'root' }),
        ],
      ],
      [
        'child',
        [
          workflowEvent(2, 'tool-workflow/run-start', { runId: 'child-run', name: 'child' }),
        ],
      ],
    ])
    const subagents = {
      listDescendants: vi.fn(async () => [
        child('child', 'inactive'),
      ]),
    }
    const ctx = {
      sessions: {
        get: (id: string) => {
          const events = store.get(id); return events === undefined
            ? undefined
            : session(events)
        },
      },
      get: (key: string) => (key === 'subagents'
        ? subagents
        : undefined),
      effect: () => () => {},
    } as unknown as Context
    const api = buildWorkflowsApi(ctx)

    const first = await api.list({ rootSessionId: 'root' })
    expect(first.runs.map(run => run.runId)).toEqual(['root-run', 'child-run'])
    expect(foldWorkflowRunsMock).toHaveBeenCalledTimes(2)

    const second = await api.list({ rootSessionId: 'root' })
    expect(second).toEqual(first)
    expect(foldWorkflowRunsMock).toHaveBeenCalledTimes(2)

    store.get('child')!.push(
      workflowEvent(3, 'tool-workflow/agent-start', {
        runId: 'child-run',
        seq: 1,
        label: 'a',
        childId: 'grand',
      }),
    )
    const third = await api.list({ rootSessionId: 'root' })
    expect(third.runs.find(run => run.runId === 'child-run')?.phases[0]?.members[0]?.label).toBe('a')
    expect(foldWorkflowRunsMock).toHaveBeenCalledTimes(3)
  })

  it('workflows.list invalidates on live-mirror growth while the store log stays put', async () => {
    type Listener = (session: unknown, event: SidebarSessionEvent) => void
    let listener: Listener | undefined
    const on = (_event: string, bound: Listener) => { listener = bound; return () => {} }
    const store = new Map<string, SidebarSessionEvent[]>([
      [
        'root',
        [
          workflowEvent(1, 'tool-workflow/run-start', { runId: 'r', name: 'mirrored' }),
        ],
      ],
    ])
    const ctx = {
      sessions: {
        get: (id: string) => {
          const events = store.get(id); return events === undefined
            ? undefined
            : session(events)
        },
      },
      get: () => undefined,
      on,
      effect: () => () => {},
    } as unknown as Context
    const api = buildWorkflowsApi(ctx)

    const first = await api.list({ rootSessionId: 'root' })
    expect(first.runs[0]).toMatchObject({ runId: 'r', status: 'running', phases: [] })
    expect(foldWorkflowRunsMock).toHaveBeenCalledTimes(1)

    const second = await api.list({ rootSessionId: 'root' })
    expect(second).toEqual(first)
    expect(foldWorkflowRunsMock).toHaveBeenCalledTimes(1)

    // Store log unchanged: only the live mirror grows with the rest of the run.
    listener?.({ id: 'root' }, workflowEvent(2, 'tool-workflow/agent-start', {
      runId: 'r',
      seq: 1,
      label: 'a',
      childId: 'c',
    }))
    listener?.({ id: 'root' }, workflowEvent(3, 'tool-workflow/run-end', { runId: 'r', stopReason: 'completed' }))
    const third = await api.list({ rootSessionId: 'root' })
    expect(third.runs[0]).toMatchObject({ runId: 'r', status: 'completed' })
    expect(third.runs[0]?.phases[0]?.members[0]?.label).toBe('a')
    expect(foldWorkflowRunsMock).toHaveBeenCalledTimes(2)
  })

  it('workflows.list stops caching an empty fold once the first run arrives', async () => {
    const events: SidebarSessionEvent[] = []
    const ctx = {
      sessions: {
        get: (id: string) => (id === 'root'
          ? session(events)
          : undefined),
      },
      get: () => undefined,
      effect: () => () => {},
    } as unknown as Context
    const api = buildWorkflowsApi(ctx)

    await expect(api.list({ rootSessionId: 'root' })).resolves.toEqual({ runs: [] })
    await expect(api.list({ rootSessionId: 'root' })).resolves.toEqual({ runs: [] })
    expect(foldWorkflowRunsMock).not.toHaveBeenCalled()

    events.push(workflowEvent(1, 'tool-workflow/run-start', { runId: 'new', name: 'new' }))
    const started = await api.list({ rootSessionId: 'root' })
    expect(started.runs.map(run => run.runId)).toEqual(['new'])
    expect(foldWorkflowRunsMock).toHaveBeenCalledTimes(1)
  })
})
