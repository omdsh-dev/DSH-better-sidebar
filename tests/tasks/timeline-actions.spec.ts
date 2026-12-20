import type { TimelineAnnotation, TimelineTree } from '../../src/client/timeline/model.ts'
import type { Context } from '../../src/shared/context-types.ts'
/**
 * Timeline write actions & portable `.timeline.json` checkpoint export tests.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildCheckpointJson,
  importTree,
  newAnnotationId,
  removeTree,
  requestControl,
  saveAnnotation,
  setPriority,
} from '../../src/client/timeline/actions.ts'

function fakeContext(options: {
  rpc?: (channel: string, method: string, payload: unknown) => Promise<{ ok: boolean, value?: unknown, error?: { message: string } }>
  prompt?: (parts: unknown, mode: string) => Promise<{ ok: boolean, error?: { message: string } }>
  running?: boolean
}) {
  const rpcCalls: Array<{ channel: string, method: string, payload: unknown }> = []
  const prompts: Array<{ parts: unknown, mode: string }> = []
  const ctx = {
    get: (key: string) => {
      if (key === 'connection') {
        return {
          rpc: {
            call: async (channel: string, method: string, payload: unknown) => {
              rpcCalls.push({ channel, method, payload })
              return options.rpc
                ? options.rpc(channel, method, payload)
                : {
                    ok: true,
                    value: { action: (payload as { action: string }).action },
                  }
            },
          },
        }
      }
      return undefined
    },
    sessions: {
      using: async (_id: string, _opts: unknown, run: (ref: { ready: Promise<{ session: unknown }> }) => Promise<unknown>) => {
        return run({
          ready: Promise.resolve({
            session: {
              getSnapshot: () => ({ openState: 'open', running: options.running ?? false }),
              prompt: async (parts: unknown, mode: string) => {
                prompts.push({ parts, mode })
                return options.prompt
                  ? options.prompt(parts, mode)
                  : { ok: true }
              },
            },
          }),
        })
      },
    },
  } as unknown as Context
  return { ctx, rpcCalls, prompts }
}

afterEach(() => { vi.restoreAllMocks() })

describe('timeline RPC actions', () => {
  it('saves annotation and sends prompt with discussion id', async () => {
    const id = newAnnotationId()
    expect(id).toMatch(/^note-[0-9a-f]{16}$/)
    const { ctx, rpcCalls, prompts } = fakeContext({
      rpc: async (_ch, _m, payload) => {
        const req = payload as { id: string, target: unknown, text: string }
        return {
          ok: true,
          value: {
            action: 'annotate',
            annotation: {
              id: req.id,
              target: req.target,
              text: req.text,
              createdAt: 1000,
              reply: null,
            },
            context: { treeTitle: 'Plan A', taskTitle: 'Task 1', status: 'active' },
          },
        }
      },
    })
    const res = await saveAnnotation(ctx, 's1', {
      id,
      target: { kind: 'task', tree: 't1', task: 'k1' },
      text: '  Check edge cases  ',
    })
    expect(res.notified).toBe(true)
    expect(rpcCalls[0]?.channel).toBe('/timeline')
    expect(prompts).toHaveLength(1)
    expect(prompts[0]?.mode).toBe('queue')
  })

  it('keeps saved annotation when prompt fails', async () => {
    const { ctx } = fakeContext({
      rpc: async (_ch, _m, payload) => {
        const req = payload as { id: string, target: unknown, text: string }
        return {
          ok: true,
          value: {
            action: 'annotate',
            annotation: {
              id: req.id,
              target: req.target,
              text: req.text,
              createdAt: 1000,
              reply: null,
            },
            context: {},
          },
        }
      },
      prompt: async () => ({
        ok: false,
        error: { message: 'busy' },
      }),
    })
    const res = await saveAnnotation(ctx, 's1', {
      target: { kind: 'tree', tree: 't1' },
      text: 'Hello',
    })
    expect(res.notified).toBe(false)
    expect(res.annotation.text).toBe('Hello')
  })

  it('dispatches control request and records delivery outcome', async () => {
    const { ctx, rpcCalls } = fakeContext({
      rpc: async (_ch, _m, payload) => {
        const req = payload as { action: string, id?: string, target?: unknown, text?: string }
        if (req.action === 'control') {
          return {
            ok: true,
            value: {
              action: 'control',
              dispatch: true,
              annotation: {
                id: req.id,
                target: req.target,
                text: req.text,
                createdAt: 1000,
                reply: null,
                control: { action: 'pause', delivery: 'sending', outcome: null },
              },
              context: { treeTitle: 'Plan A' },
            },
          }
        }
        return {
          ok: true,
          value: { action: 'delivery' },
        }
      },
      running: true,
    })
    const res = await requestControl(ctx, 's1', {
      action: 'pause',
      tree: { id: 't1', title: 'Plan A' },
    })
    expect(res.notified).toBe(true)
    expect(rpcCalls.map(c => (c.payload as { action: string }).action)).toEqual(['control', 'delivery'])
    expect((rpcCalls[1]?.payload as { delivery: string }).delivery).toBe('accepted')
  })

  it('supports priority, remove, and import RPCs', async () => {
    const { ctx, rpcCalls } = fakeContext({
      rpc: async (_ch, _m, payload) => {
        const action = (payload as { action: string }).action
        if (action === 'remove') {
          return {
            ok: true,
            value: {
              action: 'remove',
              removed: true,
              notified: true,
              draft: false,
            },
          }
        }
        if (action === 'import') {
          return {
            ok: true,
            value: {
              action: 'import',
              tree: 't-new',
              reused: false,
              notified: true,
            },
          }
        }
        return {
          ok: true,
          value: { action },
        }
      },
    })
    await setPriority(ctx, 's1', 't1', 'k1', 'P0')
    expect((await removeTree(ctx, 's1', 't1')).removed).toBe(true)
    expect((await importTree(ctx, 's1', {
      id: 'req-1',
      content: '{}',
      copy: true,
      continue: true,
    })).tree).toBe('t-new')
    expect(rpcCalls).toHaveLength(3)
  })
})

describe('buildCheckpointJson', () => {
  it('omits status and done on parent group tasks and preserves non-control discussions', () => {
    const tree: TimelineTree = {
      id: 'tree-1',
      title: 'Release Plan',
      description: 'Goal',
      createdAt: 1000,
      tasks: [
        {
          id: 'group-1',
          parent: null,
          title: 'Phase 1',
          description: '',
          status: 'active',
          done: [0, 1],
          timeShare: 1,
          remaining: null,
          mode: 'serial',
          note: '',
          details: '',
          priority: null,
          createdAt: 1000,
          updatedAt: 2000,
          history: [],
        },
        {
          id: 'leaf-1',
          parent: 'group-1',
          title: 'Build',
          description: '',
          status: 'done',
          done: [1, 1],
          timeShare: 2,
          remaining: 0,
          mode: 'serial',
          note: 'Built ok',
          details: '',
          priority: 'P1',
          createdAt: 1000,
          updatedAt: 3000,
          history: [],
        },
      ],
    }
    const annotations: TimelineAnnotation[] = [
      {
        id: 'note-1',
        target: { kind: 'task', tree: 'tree-1', task: 'leaf-1' },
        text: 'User note',
        createdAt: 2500,
        reply: { text: 'Agent reply', createdAt: 2600 },
      },
      {
        id: 'note-2',
        target: { kind: 'tree', tree: 'tree-1' },
        text: 'Pause request',
        createdAt: 2700,
        reply: null,
        control: { action: 'pause', delivery: 'accepted', outcome: null },
      },
      {
        id: 'note-3',
        target: { kind: 'report', report: 'rep-1' },
        text: 'Report note',
        createdAt: 2800,
        reply: null,
      },
    ]

    const json = buildCheckpointJson(tree, annotations, 5000, 's1')
    const tasks = json.tasks as Array<Record<string, unknown>>
    expect(tasks[0]).not.toHaveProperty('status')
    expect(tasks[0]).not.toHaveProperty('done')
    expect(tasks[1]?.status).toBe('done')
    expect(tasks[1]?.done).toEqual([1, 1])
    expect(tasks[1]?.weight).toBe(2)
    expect(tasks[1]?.priority).toBe('P1')
    expect(json.discussions).toEqual([
      {
        task: 'leaf-1',
        text: 'User note',
        createdAt: 2500,
        reply: { text: 'Agent reply', createdAt: 2600 },
      },
    ])
  })
})
