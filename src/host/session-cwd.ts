/**
 * Session working-directory resolution for the sidebar host routes.
 *
 * Attached sessions answer from the host's committed working directory;
 * detached sessions answer from their immutable stored header (via a bounded
 * cache and same-key in-flight coalescing so startup bursts never decode full
 * session logs).
 */
import type { Context } from '../shared/context-types.ts'
import { requireAbsolute } from './fs/fs-tree.ts'
import { SidebarError } from './wire.ts'

/**
 * Stored header cwd per session id, kept for the process lifetime.
 *
 * A session header is immutable, so once read the workspace address cannot
 * change. The map is bounded and every entry is a short string; it exists so
 * the sidebar's re-asks (every watch frame, every 5 s poll, every route) do
 * not even pay the header read.
 */
const storedCwdCache = new Map<string, string>()
/** Per-session in-flight header read (the same-key sharing for a cold burst). */
const storedCwdInFlight = new Map<string, Promise<string | undefined>>()
/** Bound on {@link storedCwdCache}; well above any plausible open-session set. */
const STORED_CWD_CACHE_MAX = 256

/**
 * The workspace address of a session the host has not attached: the cwd stored
 * in its immutable header.
 *
 * This is a HEADER-ONLY read (`sessionPersistence.stat` reads the first zstd
 * frame, never the log). It is deliberately not `sessionQuery.observeSession`:
 * that public cold-cwd API decodes the WHOLE artifact and hydrates every
 * projection to answer with one string, and a startup burst asks dozens of
 * times in parallel (0.28.0: 39 MB × 44 ≈ 1.7 GB, OOM). The committed
 * working_directory is adopted again the moment the host attaches the session
 * (see {@link sessionCwdOf}).
 * @param ctx - host plugin context.
 * @param sessionId - the detached session to locate.
 * @returns the stored header cwd, or undefined when the host cannot answer.
 */
export async function storedHeaderCwdOf(ctx: Context, sessionId: string): Promise<string | undefined> {
  const cached = storedCwdCache.get(sessionId)
  if (cached !== undefined)
    return cached
  const pending = storedCwdInFlight.get(sessionId)
  if (pending !== undefined)
    return pending
  const promise = (async (): Promise<string | undefined> => {
    const persistence = ctx.get('sessionPersistence')
    if (persistence?.stat === undefined)
      return undefined
    try {
      const snapshot = await persistence.stat(sessionId)
      const cwd = snapshot?.header.cwd
      if (cwd === undefined || cwd === '')
        return undefined
      storedCwdCache.set(sessionId, cwd)
      while (storedCwdCache.size > STORED_CWD_CACHE_MAX) {
        const oldest = storedCwdCache.keys().next()
        if (oldest.done)
          break
        storedCwdCache.delete(oldest.value)
      }
      return cwd
    }
    catch (error) {
      // A header read that fails must not take a whole route down: the client
      // hint below is the same workspace address in every normal deployment.
      ctx.logger.warn('dsh-better-sidebar: cannot stat stored session %s', sessionId)
      ctx.logger.warn(error)
      return undefined
    }
  })()
  storedCwdInFlight.set(sessionId, promise)
  try {
    return await promise
  }
  finally {
    storedCwdInFlight.delete(sessionId)
  }
}

/**
 * Resolve the directory a session's file/Git routes are rooted at.
 *
 * An attached session answers from the host's committed working directory
 * (following `cd` and linked worktrees), synchronously. A DETACHED session
 * answers from its stored header — the workspace address — because the only
 * public cold-cwd API decodes the whole log for that one string (see
 * {@link storedHeaderCwdOf}); the committed directory takes over again on the
 * next ask after the host attaches the session.
 * @param ctx - host plugin context.
 * @param sessionId - the session whose workspace is resolved.
 * @param clientCwd - the client's summary cwd, used only when the host cannot
 *   answer at all.
 * @returns the absolute workspace directory.
 */
export async function sessionCwdOf(ctx: Context, sessionId: string, clientCwd?: string): Promise<string> {
  const session = ctx.sessions.get(sessionId)
  // The immutable header here is the fallback, not the authority: the host's
  // committed value tracks `cd` and wins whenever it is available.
  if (session !== undefined) {
    const cwd = ctx.get('workingDirectory')?.get(session) ?? session.header.cwd
    if (cwd !== undefined && cwd !== '')
      return cwd
  }
  const stored = await storedHeaderCwdOf(ctx, sessionId)
  if (stored !== undefined) {
    // A corrupt relative cwd must be refused here: resolving it against the
    // host process cwd is exactly the "outside workspace" misclassification
    // the header read exists to avoid.
    try {
      return requireAbsolute(stored)
    }
    catch {
      throw new SidebarError('bad-request', `invalid working directory "${stored}"`)
    }
  }
  const defaultDirectory = ctx.get('workingDirectory')?.defaultDirectory
  if (defaultDirectory !== undefined && defaultDirectory !== '')
    return requireAbsolute(defaultDirectory)
  if (clientCwd !== undefined && clientCwd !== '') {
    try {
      return requireAbsolute(clientCwd)
    }
    catch {
      throw new SidebarError('bad-request', `invalid working directory "${clientCwd}"`)
    }
  }
  return process.cwd()
}
