/**
 * DSH 0.2.3-alpha.4 split `Session` construction out of `@deepseek-ai/dsh-session`:
 * the package now only declares the interface, while the real implementation
 * (`Session.fromData`) lives in `@deepseek-ai/dsh-session-store` over writable
 * `@deepseek-ai/dsh-session-data`. These specs need a REAL validated session
 * (our seed/resume code runs the host's own surface replay and validator), so
 * this fixture rebuilds the retired `Session.create(id, seed, meta, inherited)`
 * entry point on the new public pieces instead of faking a session object.
 */
import { randomUUID } from 'node:crypto'
import {
  buildSessionHeader,
  checkSessionLog,
  SessionLogOffset,
  SESSION_FORMAT_VERSION,
  type Session as SessionInterface,
  type SessionEvent,
  type SessionHeader,
  type SessionId,
  type SessionSeedEventState,
  type SessionStore as SessionStoreInterface,
} from '@deepseek-ai/dsh-session'
import { ArraySessionData, type SessionDataService } from '@deepseek-ai/dsh-session-data'
import { Session } from '@deepseek-ai/dsh-session-store'

export { Session }

/**
 * 0.3.0 binds writable session data to the `sessionData` service that created
 * it: projection-state reads forward to that service. These fixtures only
 * build detached sessions for surface replay, never read projection state, so
 * one inert binding serves every construction.
 */
const FIXTURE_DATA_SERVICE = {
  getState: () => undefined,
  getStates: () => ({}),
} as unknown as SessionDataService

/**
 * Build one validated, detached session over a seed, exactly like the retired
 * `Session.create`: a synthesized header unless one is passed, and the fork
 * inherited-cut defaulting to the whole seed.
 * @param id - session identity.
 * @param seed - events the log starts with.
 * @param meta - header overrides (cwd, parent, descriptor, …).
 * @param inheritedEventCount - inherited prefix length; defaults to the seed length.
 * @returns the constructed session (call `dispose`-free; these are detached).
 */
export function createSession(
  id: SessionId,
  seed?: readonly SessionEvent[],
  meta?: Partial<SessionHeader>,
  inheritedEventCount?: SessionLogOffset,
): SessionInterface & Session {
  const header = {
    version: SESSION_FORMAT_VERSION,
    id,
    createdAt: 1,
    // `isSeeded` is CALLER metadata (fork marker), never derived from a
    // plain seed: the retired snapshot constructor left it false for a seed.
    isSeeded: false,
    ...meta,
  } as SessionHeader
  // The retired `Session.create` was the SNAPSHOT constructor. A plain seed has
  // no inherited prefix; a SEEDED one (`isSeeded: true`) is entirely the
  // inherited prefix, which alpha.4's validator now demands explicitly ("seed
  // must equal its inherited prefix or mark its inherited cut").
  const inherited = inheritedEventCount
    ?? SessionLogOffset(meta?.isSeeded === true ? seed?.length ?? 0 : 0)
  const log = checkSessionLog(id, header, seed, inherited, 'snapshot')
  return Session.fromData(new ArraySessionData(log, FIXTURE_DATA_SERVICE), { mode: 'create' })
}

/**
 * The retired `Session.fromRestore`: replay a stored log instead of a fresh
 * seed. `mode` selects the seed aliasing policy, as the old entry did.
 */
export function restoreSession(
  id: SessionId,
  events: readonly SessionEvent[],
  header: SessionHeader,
  inheritedEventCount: SessionLogOffset,
  mode: SessionSeedEventState,
): Session {
  const log = checkSessionLog(id, header, events, inheritedEventCount, mode)
  return Session.fromData(new ArraySessionData(log, FIXTURE_DATA_SERVICE), { mode: 'restore' })
}

/** The slice of the store service that constructs, enters and announces one session. */
interface PreparedStore {
  prepare(data: InstanceType<typeof ArraySessionData>, options: { mode: 'create' | 'restore' }): Session
  enter(session: Session): () => void
  announce(session: Session): void
}

/**
 * Enter one empty store-owned session into a live SessionStore service — the
 * retired `ctx.sessions.create()`. The alpha.4 store splits construction into
 * `prepare` + `enter` + `announce`, so a route that reads `ctx.sessions.get`
 * needs all three.
 */
export function enterEmptySession(runtime: { sessions: SessionStoreInterface }, id: SessionId = randomUUID() as SessionId): Session {
  const header = buildSessionHeader(id)
  const data = new ArraySessionData(checkSessionLog(id, header, undefined, SessionLogOffset(0), 'detached'), FIXTURE_DATA_SERVICE)
  const store = runtime.sessions as unknown as PreparedStore
  const session = store.prepare(data, { mode: 'create' })
  store.enter(session)
  store.announce(session)
  return session
}
