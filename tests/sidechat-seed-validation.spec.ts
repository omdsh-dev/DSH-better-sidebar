/**
 * Seed-validator integration test: the seed built by {@link buildSidechatInheritance}
 * must be accepted by the REAL dsh-session validator (`Session.create`).
 *
 * Regression: the seed copy originally stripped the event envelope's
 * `surfaceOp` marker, and the real validator rejects surface-eligible events
 * (user/message, assistant/message, tool/result) without it — the live host
 * surfaced it as "invalid seed event at index N: ... requires a surfaceOp
 * marker" during real thread creation. This test runs the ACTUAL validator,
 * not a mock, so the class of bug cannot silently return.
 */
import { describe, expect, it } from 'vitest'
import { hostSurfaceKit } from './session-compat.ts'
import { createDetachedSession } from './session-compat.ts'
import { foldSurface } from '@deepseek-ai/dsh-session-store'
import { SessionLogOffset, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import { Session } from '@deepseek-ai/dsh-session-store'
import type { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { Context } from '@deepseek-ai/cordis'
import type { InboxState } from '@deepseek-ai/dsh-agent'
import { snapshotSubagentDescriptor } from '@deepseek-ai/dsh-subagent'
import type { SidebarSessionEvent } from '../src/context-types.ts'
import { buildSidechatInheritance } from '../src/sidechat-core.ts'

/** One live-style event with the surface marker message events carry, and
 *  the REAL message shapes the validator demands (id/role/source/content;
 *  a tool/result carries the first-class role-'tool' message 0.1.7 writes —
 *  v4 refuses the retired role-'user' + `tool-result` wrapper). */
function ev(type: string, seq: number, data: Record<string, unknown>): SidebarSessionEvent {
  const event: SidebarSessionEvent = { type, seq, time: seq * 1000, data }
  if (type === 'user/message' || type === 'assistant/message' || type === 'tool/result') {
    return { ...event, surfaceOp: 'append' } as SidebarSessionEvent
  }
  return event
}

function userMessage(text: string): Record<string, unknown> {
  return { id: `m-${text}`, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }
}

function assistantMessage(text: string): Record<string, unknown> {
  return {
    id: `m-${text}`,
    role: 'assistant',
    content: [{ type: 'text', text }],
    source: { kind: 'model', provider: 'test', model: 'model-x' },
  }
}

/** The 0.1.7 tool/result message: first-class tool role, result blocks and
 *  `isError` at the message's own top level (dsh-llm's createToolResultMessage). */
function toolResultMessage(callId: string, text: string, isError = false): Record<string, unknown> {
  return {
    id: `m-${callId}`,
    role: 'tool',
    source: { kind: 'tool', callId },
    toolCallId: callId,
    content: [{ type: 'text', text }],
    isError,
  }
}

/** The retired 0.1.6 shape: a role-'user' message wrapping the result in one
 *  `tool-result` content block. Historical logs still carry it, but the v4
 *  seed validator refuses it — the plugin's own readers must still read it. */
function legacyToolResultMessage(callId: string, text: string, isError = false): Record<string, unknown> {
  return {
    id: `m-${callId}`,
    role: 'user',
    source: { kind: 'tool', callId },
    content: [{ type: 'tool-result', toolCallId: callId, isError, content: [{ type: 'text', text }] }],
  }
}

/** One pending inbox message (the shape `agent/inbox/spliced.inserted` carries). */
const pendingMessage = (id: string, kind: string, text: string) => ({
  id,
  role: 'user',
  content: [{ type: 'text', text }],
  source: { kind },
})

/** The shape the routes pass since the marker fix: isSeeded + inheritedEventCount. */
const forkMarkedSession = (id: string, seed: readonly SidebarSessionEvent[]): Session =>
  createDetachedSession(
    id as SessionId,
    seed as never,
    { version: SESSION_FORMAT_VERSION, id: id as SessionId, createdAt: Date.now(), isSeeded: true },
    SessionLogOffset(seed.length),
  )

/** Real loop order: inbox insert → turn/start → claim deletion → step/start
 *  → user/message. One completed, fully claimed turn (seq 0-7). */
const completedTurnLog = (): SidebarSessionEvent[] => [
  ev('agent/inbox/spliced', 0, { target: 'next-turn', start: 0, inserted: [pendingMessage('m-q', 'user', 'q')] }),
  ev('turn/start', 1, { turn: 1 }),
  ev('agent/inbox/spliced', 2, { target: 'next-turn', start: 0, removedCount: 1, inserted: [] }),
  ev('step/start', 3, { turn: 1, step: 1 }),
  ev('user/message', 4, pendingMessage('m-q', 'user', 'q')),
  ev('assistant/message', 5, { turn: 1, step: 1, message: assistantMessage('a'), stream: [] }),
  ev('step/end', 6, { turn: 1, step: 1 }),
  ev('turn/end', 7, { turn: 1, reason: { kind: 'completed' } }),
]

/** Mid-turn with an UNCLAIMED tool-result context in next-step (seq 15). */
const midTurnLog = (): SidebarSessionEvent[] => [
  ...completedTurnLog(),
  ev('agent/inbox/spliced', 8, { target: 'next-turn', start: 0, inserted: [pendingMessage('m-q2', 'user', 'q2')] }),
  ev('turn/start', 9, { turn: 2 }),
  ev('agent/inbox/spliced', 10, { target: 'next-turn', start: 0, removedCount: 1, inserted: [] }),
  ev('step/start', 11, { turn: 2, step: 1 }),
  ev('user/message', 12, pendingMessage('m-q2', 'user', 'q2')),
  ev('tool/call', 13, { turn: 2, step: 1, callId: 'c1', name: 'bash', arguments: '{}' }),
  ev('tool/result', 14, { turn: 2, step: 1, message: toolResultMessage('c1', 'ok') }),
  ev('agent/inbox/spliced', 15, {
    target: 'next-step',
    start: 0,
    inserted: [pendingMessage('m-ctx', 'tool', 'tool bash finished: exit 0 ... now continue the plan')],
  }),
]

/** A parent log with a completed turn, a pending question, and an open
 *  in-progress turn (the exact shape a mid-stream thread creation sees).
 *  DSH 0.1.5 logs nothing for the in-flight step: its deltas are
 *  process-local `agent/assistant-stream` frames, not session events. */
function parentLog(): SidebarSessionEvent[] {
  return [
    ev('user/message', 0, userMessage('first question')),
    ev('turn/start', 1, { turn: 1 }),
    ev('step/start', 2, { turn: 1, step: 1 }),
    ev('assistant/message', 3, { turn: 1, step: 1, message: assistantMessage('first answer'), stream: [] }),
    ev('step/end', 4, { turn: 1, step: 1 }),
    ev('turn/end', 5, { turn: 1, reason: { kind: 'completed' } }),
    ev('user/message', 6, userMessage('pending question')),
    ev('turn/start', 7, { turn: 2 }),
    ev('step/start', 8, { turn: 2, step: 1 }),
  ]
}

describe('sidechat seed against the real dsh-session validator', () => {
  it('accepts a seed with a completed turn + pending user message + synthetically closed open turn', () => {
    const { seed, snapshot } = buildSidechatInheritance(parentLog(), hostSurfaceKit)
    expect(snapshot).toBeNull()
    // The REAL validator: this throws when an envelope field was stripped
    // (the reported regression) or the turn balance is off.
    const child = createDetachedSession('session-validator-test' as SessionId, seed as never)
    const types = child.snapshotEvents().map(event => event.type)
    expect(types).toEqual([
      'user/message', 'turn/start', 'step/start', 'assistant/message', 'step/end', 'turn/end',
      'user/message', 'turn/start', 'step/start', 'step/end', 'turn/end',
      'session/end-seed',
    ])
    // The synthetic close is honest: the frozen turn ends interrupted.
    const turnEnd = child.snapshotEvents().findLast(event => event.type === 'turn/end')
    expect(turnEnd?.data).toEqual({ turn: 2, reason: { kind: 'interrupted' } })
  })

  it('accepts a dangling-tool-call fallback seed (cut before the open turn)', () => {
    const log = [
      ...parentLog().slice(0, 7),
      ev('turn/start', 7, { turn: 2 }),
      ev('step/start', 8, { turn: 2, step: 1 }),
      ev('tool/call', 9, { turn: 2, step: 1, callId: 'c1', name: 'bash', arguments: '{"cmd":"sleep"}' }),
    ]
    const { seed, snapshot } = buildSidechatInheritance(log, hostSurfaceKit)
    expect(snapshot).not.toBeNull()
    const child = createDetachedSession('session-validator-fallback' as SessionId, seed as never)
    expect(child.snapshotEvents().map(event => event.type).at(-1)).toBe('session/end-seed')
  })

  it('refuses the retired 0.1.6 tool-result wrapper (why every fixture uses the tool-role message)', () => {
    const legacy = [
      ev('user/message', 0, userMessage('q')),
      ev('turn/start', 1, { turn: 1 }),
      ev('step/start', 2, { turn: 1, step: 1 }),
      ev('tool/call', 3, { turn: 1, step: 1, callId: 'c1', name: 'bash', arguments: '{}' }),
      ev('tool/result', 4, { turn: 1, step: 1, message: legacyToolResultMessage('c1', 'ok') }),
      ev('turn/end', 5, { turn: 1, reason: { kind: 'completed' } }),
    ]
    // Session format v4 made tool results first-class role-'tool' messages;
    // a seed still carrying the wrapper cannot be adopted at all.
    expect(() => createDetachedSession('session-validator-legacy' as SessionId, legacy as never))
      .toThrow(/message must have role "tool"/)
  })

  it('still READS a legacy 0.1.6-shaped tool result when building the snapshot (compat)', () => {
    // Historical logs keep the wrapper shape forever, so the plugin's own
    // readers must keep reading it even though the validator refuses it.
    const log = [
      ev('user/message', 0, userMessage('q')),
      ev('turn/start', 1, { turn: 1 }),
      ev('step/start', 2, { turn: 1, step: 1 }),
      ev('tool/call', 3, { turn: 1, step: 1, callId: 'c1', name: 'bash', arguments: '{"cmd":"ls"}' }),
      ev('tool/result', 4, { turn: 1, step: 1, message: legacyToolResultMessage('c1', 'legacy ok') }),
      // A second call with no result yet: the open turn cannot be closed
      // honestly, so the inheritance falls back to the snapshot — where the
      // legacy-shaped result above must still surface.
      ev('tool/call', 5, { turn: 1, step: 1, callId: 'c2', name: 'bash', arguments: '{"cmd":"sleep"}' }),
    ]
    const { snapshot } = buildSidechatInheritance(log, hostSurfaceKit)
    expect(snapshot).not.toBeNull()
    expect(snapshot).toContain('Result: legacy ok')
  })

  it('accepts the durable subagent descriptor the routes append to the seed', () => {
    // Regression guard for the catalog-corrupt fix: a cold thread WITHOUT a
    // descriptor renders as a 'corrupt' diagnostic in the host subagents.list.
    // The descriptor is a log-only event appended INSIDE the seed (before the
    // end-seed marker); the real validator must accept the combined seed.
    const { seed } = buildSidechatInheritance(parentLog(), hostSurfaceKit)
    const descriptor = snapshotSubagentDescriptor({
      mode: 'continuable',
      provider: 'sidechat',
      label: 'Side: test',
    })
    const withDescriptor = [
      ...seed,
      { type: 'subagent/descriptor', seq: seed.length, time: Date.now(), data: descriptor },
    ]
    const child = createDetachedSession('session-validator-descriptor' as SessionId, withDescriptor as never)
    const types = child.snapshotEvents().map(event => event.type)
    expect(types.at(-2)).toBe('subagent/descriptor')
    expect(types.at(-1)).toBe('session/end-seed')
  })
})

describe('sidechat seed fork markers vs the reconstructed inbox', () => {
  /**
   * Regression: the thread-create call originally passed `seed` WITHOUT the
   * fork-marker pair (`meta.isSeeded: true` + `inheritedEventCount`). A seed
   * without them is REPLAY history, not an inherited prefix, so the child's
   * ownEvents() includes the whole seed and its inbox fold replays the
   * parent's `agent/inbox/spliced` events — inheriting whatever input sat
   * UNCLAIMED in the parent at the click moment (a queued follow-up, or a
   * tool-result context spliced into next-step between step boundaries of a
   * long-running turn). The first side prompt then claimed and SENT that stale
   * message before the boundary + question.
   *
   * The fold below is the standard inbox projection's rule
   * (`inboxProjectionDefinition` in `@deepseek-ai/dsh-agent-loop/inbox`,
   * which 0.1.5 does not re-export from the package root): pending input is
   * reconstructed from the session's OWN splice events, so the
   * `inheritedEventCount` the marker pair supplies is exactly what keeps the
   * inherited prefix out of it.
   */
  const inboxOver = (session: Session): { nextTurn: number; nextStep: number } => {
    let state: InboxState = { 'next-turn': [], 'next-step': [] }
    for (const event of session.ownEvents()) {
      if (event.type !== 'agent/inbox/spliced') continue
      const splice = event.data
      const list = state[splice.target]
      state = {
        ...state,
        [splice.target]: list.toSpliced(splice.start, splice.removedCount ?? 0, ...splice.inserted),
      }
    }
    return { nextTurn: state['next-turn'].length, nextStep: state['next-step'].length }
  }

  it('inherits the parent\'s UNCLAIMED next-step tool context without the fork markers (root cause)', () => {
    // Parent mid-turn (user queue empty): the bash tool returned and spliced
    // its follow-up context into next-step; the next step boundary has not
    // claimed it yet. The reported long-context scenario.
    const { seed } = buildSidechatInheritance(midTurnLog(), hostSurfaceKit)
    // OLD call shape (seed only): the whole seed counts as own events and the
    // phantom context is inherited as pending input.
    const unmarked = createDetachedSession('session-inbox-unmarked' as SessionId, seed as never)
    expect(unmarked.ownEvents().length).toBe(seed.length + 1)
    expect(inboxOver(unmarked)).toEqual({ nextTurn: 0, nextStep: 1 })
  })

  it('inherits the parent\'s QUEUED follow-up (next-turn) without the fork markers', () => {
    const queued = pendingMessage('m-queued', 'user', 'queued second message')
    const log: SidebarSessionEvent[] = [
      ...completedTurnLog(),
      ev('agent/inbox/spliced', 8, { target: 'next-turn', start: 0, inserted: [queued] }),
    ]
    const { seed } = buildSidechatInheritance(log, hostSurfaceKit)
    const unmarked = createDetachedSession('session-inbox-unmarked-turn' as SessionId, seed as never)
    expect(inboxOver(unmarked)).toEqual({ nextTurn: 1, nextStep: 0 })
  })

  it('the fork-marker pair (isSeeded + inheritedEventCount) empties the ownEvents()-based fold', () => {
    // Same mid-turn log as the root-cause case, plus the descriptor the
    // routes append — exactly what sidechat.start passes to agents.create.
    // NOTE: this pins the marker pair's ownEvents() cut only — necessary but
    // NOT sufficient for the RUNTIME inbox, which folds the full log (the
    // describe below proves the hole and the route's clear() fence).
    const { seed } = buildSidechatInheritance(midTurnLog(), hostSurfaceKit)
    const withDescriptor = [
      ...seed,
      {
        type: 'subagent/descriptor',
        seq: seed.length,
        time: Date.now(),
        data: snapshotSubagentDescriptor({ mode: 'continuable', provider: 'sidechat', label: 'Side: test' }),
      } as unknown as SidebarSessionEvent,
    ]
    const marked = forkMarkedSession('session-inbox-marked', withDescriptor)
    // Only the end-seed marker is own; the transcript cut is unchanged.
    expect(marked.ownEvents().map(event => event.type)).toEqual(['session/end-seed'])
    expect(marked.snapshotEvents().map(event => event.type).at(-1)).toBe('session/end-seed')
    expect(inboxOver(marked)).toEqual({ nextTurn: 0, nextStep: 0 })
  })
})

describe('sidechat seed vs the REAL projection registry (the runtime inbox path)', () => {
  /**
   * Regression: the long-conversation queued-input leak reappeared with the
   * marker pair in place. The RUNTIME inbox of a live thread is not the
   * ownEvents() fold above — it is `ReactLoopInbox.current()` →
   * `ctx.sessionProjections.stateOf(session, 'inbox')` →
   * `SessionProjectionRegistry.cellFor`, which folds `session.snapshotEvents()`
   * — the FULL log, inherited seed prefix included — because the standard
   * inbox projection's `init` ignores `inheritedEventCount` and the
   * registry's `session/created` eager init skips every seeded session
   * (seq !== 0). The seed's `agent/inbox/spliced` events therefore replay as
   * the child's live pending input.
   *
   * The definition below mirrors the OBSERVABLE fold of
   * `inboxProjectionDefinition` from `@deepseek-ai/dsh-agent-loop` (the real
   * symbol is not re-exported from the package root): same key, same schema
   * shape, same splice application. DSH 0.2.0-rc.2 additionally validates the
   * splice range and rejects duplicate pending ids; those guards only reject
   * malformed history, which is not what this spec pins, so the copy stays
   * minimal — the assertions below only read `next-turn` / `next-step`.
   */
  const inboxDefinition = {
    key: 'inbox',
    stateVersion: 1,
    stateSchema: { parse: (value: unknown) => value },
    init: () => ({ 'next-turn': [] as unknown[], 'next-step': [] as unknown[] }),
    apply: (state: { 'next-turn': unknown[]; 'next-step': unknown[] }, event: { type: string; data: Record<string, unknown> }) => {
      if (event.type !== 'agent/inbox/spliced') return state
      const splice = event.data
      const target = splice.target as 'next-turn' | 'next-step'
      const next = state[target].toSpliced(
        splice.start as number,
        (splice.removedCount as number | undefined) ?? 0,
        ...splice.inserted as unknown[],
      )
      return { ...state, [target]: next }
    },
  }

  /** One registry wired the way the live host wires it (root context). */
  const registry = (): SessionProjectionRegistry => {
    const reg = new SessionProjectionRegistry(new Context())
    reg.register(inboxDefinition as never)
    return reg
  }

  const buildMarkedChild = (): Session => {
    // Mid-turn parent log with BOTH unclaimed shapes: the tool-result
    // context in next-step (seq 15) and a follow-up queued while running in
    // next-turn (seq 16) — the reported long-conversation scenario.
    const log: SidebarSessionEvent[] = [
      ...midTurnLog(),
      ev('agent/inbox/spliced', 16, { target: 'next-turn', start: 0, inserted: [pendingMessage('m-late', 'user', 'queued while running')] }),
    ]
    const { seed } = buildSidechatInheritance(log, hostSurfaceKit)
    const withDescriptor = [
      ...seed,
      {
        type: 'subagent/descriptor',
        seq: seed.length,
        time: Date.now(),
        data: snapshotSubagentDescriptor({ mode: 'continuable', provider: 'sidechat', label: 'Side: test' }),
      } as unknown as SidebarSessionEvent,
    ]
    return forkMarkedSession('session-inbox-registry', withDescriptor)
  }

  it('the fork-marker pair ALONE leaves the phantom input live in the runtime inbox (the rc.2 projection hole)', () => {
    const state = registry().stateOf(buildMarkedChild(), 'inbox') as { 'next-turn': unknown[]; 'next-step': unknown[] }
    // The markers cut ownEvents() but the registry folds the FULL log, so
    // the parent's unclaimed next-step context AND queued follow-up are the
    // child's live pending input — exactly what the route's post-create
    // inbox.clear() fences. If a future DSH makes the projection
    // fork-aware, this assertion fails on the version bump: drop the
    // route's fence then.
    expect(state['next-step']).toHaveLength(1)
    expect(state['next-turn']).toHaveLength(1)
  })

  it('the route\'s post-create clear() empties the runtime inbox durably', () => {
    const reg = registry()
    const child = buildMarkedChild()
    // ReactLoopInbox.clear() logs one compensating splice per non-empty
    // list, next-step first, removedCount = the current length.
    const before = reg.stateOf(child, 'inbox') as { 'next-turn': unknown[]; 'next-step': unknown[] }
    child.append('agent/inbox/spliced', { target: 'next-step', start: 0, removedCount: before['next-step'].length, inserted: [] })
    child.append('agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: before['next-turn'].length, inserted: [] })
    const after = reg.stateOf(child, 'inbox') as { 'next-turn': unknown[]; 'next-step': unknown[] }
    expect(after['next-step']).toHaveLength(0)
    expect(after['next-turn']).toHaveLength(0)
    // The compensations are the child's OWN events (after the end-seed
    // marker): they persist with the session, so a cold resume folds the
    // stored log to the same empty state, and the transcript cut is
    // unchanged (splices never render).
    expect(child.ownEvents().map(event => event.type))
      .toEqual(['session/end-seed', 'agent/inbox/spliced', 'agent/inbox/spliced'])
  })
})
