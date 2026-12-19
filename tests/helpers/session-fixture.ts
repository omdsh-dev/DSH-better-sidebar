import type { SessionId, SessionStore as SessionStoreInterface } from '@deepseek-ai/dsh-session'
import type { SessionDataService } from '@deepseek-ai/dsh-session-data'
/**
 * One detached session for route specs (the retired `ctx.sessions.create()`
 * without storage).
 *
 * DSH 0.3.0 binds `ArraySessionData` to the `sessionData` service it is created
 * through, so a detached fixture has to pass one. The changes route only
 * appends and reads events — it never reads registered states — so a minimal
 * stand-in is enough here; it refuses state reads loudly instead of silently
 * serving empty states.
 */
import { randomUUID } from 'node:crypto'
import {
  buildSessionHeader,
  checkSessionLog,

  SessionLogOffset,

} from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import { Session } from '@deepseek-ai/dsh-session-store'

export { Session }

const DETACHED_DATA_SERVICE = {
  getState: () => undefined,
  getStates: () => { throw new Error('detached session data has no state service') },
} as unknown as SessionDataService

/** The slice of the store service that constructs, enters and announces one session. */
interface PreparedStore {
  prepare: (data: ArraySessionData, options: { mode: 'create' | 'restore' }) => Session
  enter: (session: Session) => () => void
  announce: (session: Session) => void
}

/**
 * Enter one empty store-owned session into a live SessionStore service. The
 * store splits construction into `prepare` + `enter` + `announce`, so a route
 * that reads `ctx.sessions.get` needs all three.
 * @param runtime - the Cordis context carrying `sessions`.
 * @param id - session identity; a random id by default.
 * @returns the entered session.
 */
export function enterEmptySession(runtime: { sessions: SessionStoreInterface }, id: SessionId = randomUUID() as SessionId): Session {
  const header = buildSessionHeader(id)
  const log = checkSessionLog(id, header, undefined, SessionLogOffset(0), 'detached')
  const data = new ArraySessionData(log, DETACHED_DATA_SERVICE)
  const store = runtime.sessions as unknown as PreparedStore
  const session = store.prepare(data, { mode: 'create' })
  store.enter(session)
  store.announce(session)
  return session
}
