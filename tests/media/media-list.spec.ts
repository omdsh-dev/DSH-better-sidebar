import type { Context, SidebarSessionEvent } from '../../src/shared/context-types.ts'
/**
 * `media.list` reads the session log the host has: the live session first, the
 * persisted artifact otherwise. These cases pin the fold contract at the API
 * boundary and the per-mount cache's `seq` invalidation.
 */
import { describe, expect, it } from 'vitest'
import { buildMediaApi } from '../../src/host/media/media-routes.ts'

/** One image attachment reference as the log carries it. */
function imageRef(id: string, name = 'shot.png'): Record<string, unknown> {
  return {
    attachmentId: id,
    mediaType: 'image/png',
    bytes: 12,
    width: 4,
    height: 3,
    name,
  }
}

/** One `{ type: 'image' }` block. */
function imageBlock(id: string, name?: string): Record<string, unknown> {
  return {
    type: 'image',
    attachment: imageRef(id, name),
  }
}

/** One log event. */
function event(seq: number, type: string, data: Record<string, unknown>): SidebarSessionEvent {
  return { type, seq, time: 1_000 + seq, data }
}

/**
 * A context double carrying only what the media catalogue touches.
 * @param options.sessionId - the live session id; omitted means detached.
 * @param options.events - the live session's event log.
 * @param options.persisted - the persisted log, when the session is NOT live.
 */
function contextWith(options: {
  sessionId?: string
  events?: readonly SidebarSessionEvent[]
  persisted?: readonly SidebarSessionEvent[]
}): Context {
  return {
    sessions: {
      get: (id: string) => (options.events === undefined || options.sessionId !== id
        ? undefined
        : {
            header: {},
            snapshotEvents: () => options.events,
          }),
    },
    get: (key: string) => {
      if (key !== 'sessionPersistence' || options.persisted === undefined)
        return undefined
      return {
        open: async () => ({
          header: {},
          read: async () => ({ events: options.persisted }),
          close: async () => {},
        }),
      }
    },
  } as unknown as Context
}

describe('media.list', () => {
  it('folds the live session log, newest first', async () => {
    const ctx = contextWith({
      sessionId: 's1',
      events: [
        event(1, 'user/message', {
          content: [
            imageBlock('sha256:aa'),
          ],
          source: { kind: 'user' },
        }),
        event(2, 'tool/result', {
          message: {
            content: [
              imageBlock('sha256:bb'),
            ],
          },
        }),
        event(3, 'deliverables/presented', {
          files: [
            { path: '/workspace/report.pdf' },
          ],
        }),
      ],
    })
    const api = buildMediaApi(ctx)
    const value = await api['media.list']({ sessionId: 's1' })
    expect(value.rows.map(row => row.id)).toEqual(['/workspace/report.pdf', 'sha256:bb', 'sha256:aa'])
    expect(value.rows[2]).toMatchObject({ id: 'sha256:aa', kind: 'image', source: 'user' })
  })

  it('falls back to the persisted log for a detached session', async () => {
    const ctx = contextWith({
      persisted: [
        event(7, 'user/message', {
          content: [
            imageBlock('sha256:zz'),
          ],
        }),
      ],
    })
    const api = buildMediaApi(ctx)
    const value = await api['media.list']({ sessionId: 'detached' })
    expect(value.rows.map(row => row.id)).toEqual(['sha256:zz'])
  })

  it('answers an empty catalogue when neither source can be read', async () => {
    const api = buildMediaApi(contextWith({}))
    const value = await api['media.list']({ sessionId: 'nope' })
    expect(value).toEqual({ rows: [] })
  })

  it('reuses the folded catalogue until the live session appends', async () => {
    let events: readonly SidebarSessionEvent[] = [
      event(1, 'user/message', {
        content: [
          imageBlock('sha256:aa'),
        ],
      }),
    ]
    let seq = 1
    let reads = 0
    const session = {
      header: {},
      get seq() { return seq },
      snapshotEvents: () => {
        reads += 1
        return events
      },
    }
    const ctx = {
      sessions: {
        get: (id: string) => (id === 's1'
          ? session
          : undefined),
      },
      get: () => undefined,
    } as unknown as Context
    const api = buildMediaApi(ctx)

    await api['media.list']({ sessionId: 's1' })
    await api['media.list']({ sessionId: 's1' })
    expect(reads).toBe(1)

    events = [
      ...events,
      event(2, 'tool/result', {
        message: {
          content: [
            imageBlock('sha256:bb'),
          ],
        },
      }),
    ]
    seq = 2
    await api['media.list']({ sessionId: 's1' })
    expect(reads).toBe(2)
  })

  it('refuses a payload without a session id', async () => {
    const api = buildMediaApi(contextWith({}))
    await expect(api['media.list']({})).rejects.toThrow(/sessionId/)
  })
})
