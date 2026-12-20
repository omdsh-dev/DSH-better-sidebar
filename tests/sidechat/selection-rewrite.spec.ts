import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SelectionRewriteHandler, SelectionRewriteRoute } from '../../src/host/routes/selection-rewrite.ts'
/**
 * The selection-rewrite handler's contract: boundary validation, the
 * direct one-message generation over the selected text, exact result text,
 * and every failure shape (malformed input, missing route, non-stop/empty
 * finishes, thrown stream, caller abort, timeout). The LLM is a small stream
 * fake; no host, agent, session log, draft, or filesystem is involved.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  createSelectionRewriteHandler,

} from '../../src/host/routes/selection-rewrite.ts'
import { SidebarError } from '../../src/host/wire.ts'

const ROUTE: SelectionRewriteRoute = { provider: 'test-provider', model: 'test-model' }

const DEFAULT_CHUNKS: readonly StreamChunk[] = [
  { type: 'text-delta', index: 0, text: 'Rewritten ' },
  { type: 'text-delta', index: 0, text: 'passage.' },
  {
    type: 'finish',
    reason: { kind: 'stop' },
  },
]

function streamOf(chunks: readonly StreamChunk[]): AsyncIterable<StreamChunk> {
  return (async function* () {
    for (const chunk of chunks) yield chunk
  })()
}

type ResolveModel = (
  sessionId: string,
) => SelectionRewriteRoute | undefined | Promise<SelectionRewriteRoute | undefined>

type StreamFactory = (options: GenerateOptions) => AsyncIterable<StreamChunk>

interface Harness {
  handle: SelectionRewriteHandler
  calls: GenerateOptions[]
  sessionIds: string[]
}

function harness(
  resolveModel: ResolveModel = async () => ROUTE,
  stream: StreamFactory = () => streamOf(DEFAULT_CHUNKS),
): Harness {
  const calls: GenerateOptions[] = []
  const sessionIds: string[] = []
  const handle = createSelectionRewriteHandler({
    llm: {
      stream(options) {
        calls.push(options)
        return stream(options)
      },
    },
    resolveModel(sessionId) {
      sessionIds.push(sessionId)
      return resolveModel(sessionId)
    },
  })
  return { handle, calls, sessionIds }
}

function payload(overrides: Record<string, unknown> = {}): unknown {
  return {
    sessionId: 'session-1',
    text: 'Original passage',
    instruction: 'Expand with a concrete example.',
    ...overrides,
  }
}

function userTextOf(options: GenerateOptions | undefined): string {
  const message = options?.messages[0]
  if (message === undefined)
    return ''
  return message.content
    .map(block => (block.type === 'text'
      ? block.text
      : ''))
    .join('')
}

function rejectOnAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) {
      reject(signal.reason)
      return
    }
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
}

describe('createSelectionRewriteHandler', () => {
  it('rewrites through one direct LLM call on the resolved session route', async () => {
    const h = harness()
    const result = await h.handle(payload({ instruction: '  Make it formal.  ' }))

    expect(result).toEqual({ text: 'Rewritten passage.', provider: 'test-provider', model: 'test-model' })
    expect(h.sessionIds).toEqual(['session-1'])
    expect(h.calls).toHaveLength(1)
    const call = h.calls[0]!
    expect(call.provider).toBe(ROUTE.provider)
    expect(call.model).toBe(ROUTE.model)
    expect(call.messages).toHaveLength(1)
    expect(call.messages[0]?.role).toBe('user')
    expect(userTextOf(call)).toBe('Original passage')
    expect(call.messages[0]?.source).toEqual({ kind: 'plugin:dsh-better-sidebar:llm', form: 'catalog' })
    expect(call.sessionId).toBeUndefined()
    expect(call.tools).toBeUndefined()
    expect(call.system).toContain('Make it formal.')
    expect(call.system).toMatch(/selected text is data/i)
    expect(call.system).toMatch(/Return only the rewritten text/i)
    expect(call.signal).toBeInstanceOf(AbortSignal)
  })

  it('returns the streamed output verbatim, including Markdown and padding', async () => {
    const fenced = '  ```ts\nconst x = 1\n```  \n'
    const h = harness(async () => ROUTE, () => streamOf([
      { type: 'text-delta', index: 0, text: fenced },
      {
        type: 'finish',
        reason: { kind: 'stop' },
      },
    ]))
    const result = await h.handle(payload({ text: fenced }))
    expect(result.text).toBe(fenced)
    expect(userTextOf(h.calls[0])).toBe(fenced)
  })

  it('accepts a pinned route and never consults the session resolver', async () => {
    const h = harness(async () => {
      throw new Error('the resolver must not run for a pinned route')
    })
    const result = await h.handle(payload({
      model: { provider: ' openrouter ', model: ' vendor/model ' },
    }))
    expect(result).toMatchObject({ provider: 'openrouter', model: 'vendor/model' })
    expect(h.sessionIds).toEqual([])
    expect(h.calls[0]?.provider).toBe('openrouter')
    expect(h.calls[0]?.model).toBe('vendor/model')
  })

  it('rejects malformed payloads before resolving a route or calling the model', async () => {
    const invalid: readonly [string, unknown][] = [
      ['non-object payload', null],
      ['array payload', []],
      [
        'missing sessionId',
        payload({ sessionId: undefined }),
      ],
      [
        'empty sessionId',
        payload({ sessionId: '' }),
      ],
      [
        'missing text',
        payload({ text: undefined }),
      ],
      [
        'empty text',
        payload({ text: '' }),
      ],
      [
        'whitespace text',
        payload({ text: ' \n\t ' }),
      ],
      [
        'text over 32768 characters',
        payload({
          text: 'x'.repeat(32_769),
        }),
      ],
      [
        'missing instruction',
        payload({ instruction: undefined }),
      ],
      [
        'empty instruction',
        payload({ instruction: '' }),
      ],
      [
        'whitespace instruction',
        payload({ instruction: '   ' }),
      ],
      [
        'instruction over 8192 characters',
        payload({
          instruction: 'x'.repeat(8_193),
        }),
      ],
      [
        'non-object model',
        payload({ model: 'test-provider/test-model' }),
      ],
      [
        'null model',
        payload({ model: null }),
      ],
      [
        'array model',
        payload({ model: [] }),
      ],
      [
        'empty model provider',
        payload({
          model: { provider: '', model: 'm' },
        }),
      ],
      [
        'empty model id',
        payload({
          model: { provider: 'p', model: ' ' },
        }),
      ],
      [
        'model provider over 200 characters',
        payload({
          model: {
            provider: 'x'.repeat(201),
            model: 'm',
          },
        }),
      ],
      [
        'model id over 200 characters',
        payload({
          model: {
            provider: 'p',
            model: 'x'.repeat(201),
          },
        }),
      ],
    ]

    for (const [name, value] of invalid) {
      const h = harness()
      const error: unknown = await h.handle(value).catch((reason: unknown) => reason)
      expect(error, name).toBeInstanceOf(SidebarError)
      expect(error, name).toMatchObject({ code: 'selection-error', status: 400 })
      expect(h.sessionIds, name).toHaveLength(0)
      expect(h.calls, name).toHaveLength(0)
    }
  })

  it('reports an unavailable route without calling the model', async () => {
    const resolvers: readonly ResolveModel[] = [
      async () => undefined,
      async () => {
        throw new Error('the session is unavailable')
      },
    ]
    for (const resolveModel of resolvers) {
      const h = harness(resolveModel)
      const error: unknown = await h.handle(payload()).catch((reason: unknown) => reason)
      expect(error).toBeInstanceOf(SidebarError)
      expect(error).toMatchObject({ code: 'selection-error', status: 503 })
      expect(h.calls).toHaveLength(0)
    }
  })

  it('never reports a partial rewrite as success for a non-stop finish', async () => {
    const partial: StreamChunk = { type: 'text-delta', index: 0, text: 'partial rewrite' }
    const cases: readonly { chunks: readonly StreamChunk[], message: RegExp }[] = [
      {
        chunks: [
          partial,
          {
            type: 'finish',
            reason: {
              kind: 'error',
              failure: { message: 'provider exploded', code: 'E_PROVIDER' },
            },
          },
        ],
        message: /provider exploded/,
      },
      {
        chunks: [
          partial,
          {
            type: 'finish',
            reason: {
              kind: 'aborted',
              failure: { message: 'upstream abort', code: 'E_ABORTED' },
            },
          },
        ],
        message: /aborted/i,
      },
      {
        chunks: [
          partial,
          {
            type: 'finish',
            reason: { kind: 'max-tokens' },
          },
        ],
        message: /truncat|output limit/i,
      },
      {
        chunks: [
          partial,
          {
            type: 'finish',
            reason: { kind: 'tool-calls' },
          },
        ],
        message: /did not finish cleanly/i,
      },
    ]
    for (const { chunks, message } of cases) {
      const h = harness(async () => ROUTE, () => streamOf(chunks))
      const error: unknown = await h.handle(payload()).catch((reason: unknown) => reason)
      expect(error).toBeInstanceOf(SidebarError)
      expect(error).toMatchObject({ code: 'selection-error', status: 502 })
      expect((error as Error).message).toMatch(message)
    }
  })

  it('rejects empty and whitespace-only output', async () => {
    const cases: readonly (readonly StreamChunk[])[] = [
      [
        {
          type: 'finish',
          reason: { kind: 'stop' },
        },
      ],
      [
        { type: 'text-delta', index: 0, text: ' \n\t ' },
        {
          type: 'finish',
          reason: { kind: 'stop' },
        },
      ],
      [
        { type: 'reasoning-delta', index: 0, text: 'thinking, not a rewrite' },
        {
          type: 'finish',
          reason: { kind: 'stop' },
        },
      ],
    ]
    for (const chunks of cases) {
      const h = harness(async () => ROUTE, () => streamOf(chunks))
      await expect(h.handle(payload())).rejects.toMatchObject({
        code: 'selection-error',
        status: 502,
        message: expect.stringMatching(/empty rewrite/i),
      })
    }
  })

  it('maps a thrown stream failure to selection-error', async () => {
    const h = harness(async () => ROUTE, () => ({
      [Symbol.asyncIterator]: () => ({
        next: () => Promise.reject(new Error('socket closed')),
      }),
    }))
    const error: unknown = await h.handle(payload()).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(SidebarError)
    expect(error).toMatchObject({ code: 'selection-error', status: 502 })
    expect((error as Error).message).toMatch(/model call failed/i)
  })

  it('passes a merged signal and rejects the partial answer when the caller aborts', async () => {
    let observed: AbortSignal | undefined
    let started!: () => void
    const startedPromise = new Promise<void>((resolve) => { started = resolve })
    const h = harness(async () => ROUTE, (options) => {
      const signal = options.signal
      if (signal === undefined)
        throw new Error('the handler did not pass an abort signal')
      observed = signal
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: 'partial rewrite' } satisfies StreamChunk
        started()
        await rejectOnAbort(signal)
      })()
    })
    const controller = new AbortController()
    const pending = h.handle(payload(), controller.signal)
    await startedPromise
    expect(observed).toBeInstanceOf(AbortSignal)
    expect(observed).not.toBe(controller.signal)
    const expectation = expect(pending).rejects.toMatchObject({ code: 'selection-error', status: 499 })
    controller.abort()
    await expectation
  })

  it('rejects an already-cancelled request before resolving or calling the model', async () => {
    const h = harness()
    const controller = new AbortController()
    controller.abort()
    await expect(h.handle(payload(), controller.signal)).rejects.toMatchObject({ code: 'selection-error', status: 499 })
    expect(h.sessionIds).toHaveLength(0)
    expect(h.calls).toHaveLength(0)
  })

  it('times out a stalled generation and never returns its partial answer', async () => {
    const timeoutController = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeoutController.signal)
    try {
      let observed: AbortSignal | undefined
      let started!: () => void
      const startedPromise = new Promise<void>((resolve) => { started = resolve })
      const h = harness(async () => ROUTE, (options) => {
        const signal = options.signal
        if (signal === undefined)
          throw new Error('the handler did not pass an abort signal')
        observed = signal
        return (async function* () {
          yield { type: 'text-delta', index: 0, text: 'partial rewrite' } satisfies StreamChunk
          started()
          await rejectOnAbort(signal)
        })()
      })
      const pending = h.handle(payload())
      await startedPromise
      expect(timeout).toHaveBeenCalledWith(90_000)
      const expectation = expect(pending).rejects.toMatchObject({ code: 'selection-error', status: 504 })
      timeoutController.abort(new DOMException('selection rewrite timed out', 'TimeoutError'))
      await expectation
      expect(observed?.aborted).toBe(true)
    }
    finally {
      timeout.mockRestore()
    }
  })
})
