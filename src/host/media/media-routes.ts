/**
 * The session media catalogue's host half: fold a conversation's durable event
 * log into the media rows the viewer lists.
 *
 * `media.list` is the one method this layer exposes today. The raw byte route
 * and the durable thumbnail slots build on the same catalogue in follow-up
 * changes, which is why the fold and its cache live here rather than inside a
 * single route handler.
 */
import type { Context, SidebarSessionEvent } from '../../shared/context-types.ts'
import type { MediaListValue, SessionMediaItem } from '../../shared/session-media.ts'
import type { MediaCaches } from './media-cache.ts'
import { foldSessionMedia } from '../../shared/session-media.ts'
import { readPersistedSessionOf } from '../session-store.ts'
import { requireString } from '../wire.ts'
import { createMediaCaches } from './media-cache.ts'

/** Newest events one fold reads; a pathological log is trimmed rather than refused. */
const MAX_EVENTS = 200_000

/** One cached catalogue: the folded rows plus the log length they came from. */
interface FoldedCatalogue {
  /** The live session's `seq` at fold time (absent for a detached session). */
  seq: number | undefined
  rows: readonly SessionMediaItem[]
}

/**
 * Read one session's whole event log: live when the host has the session
 * attached, persisted otherwise.
 * @param ctx - host plugin context.
 * @param sessionId - the session to read.
 * @returns the events, or none when the session cannot be read at all.
 */
async function sessionEvents(ctx: Context, sessionId: string): Promise<readonly SidebarSessionEvent[]> {
  const live = ctx.sessions.get(sessionId)
  if (live !== undefined)
    return live.snapshotEvents()
  return (await readPersistedSessionOf(ctx, sessionId))?.events ?? []
}

/**
 * One session's folded catalogue, memoized per MOUNT.
 *
 * A LIVE session invalidates itself: the cache entry records the `seq` it was
 * folded at, and a session that appended since then re-folds (which is exactly
 * the moment a new picture can appear). A detached session has no live cursor,
 * so it rides the TTL alone.
 * @param ctx - host plugin context.
 * @param caches - this mount's cache set.
 * @param sessionId - the session to fold.
 * @returns every media row, newest first.
 */
async function catalogueOf(
  ctx: Context,
  caches: MediaCaches,
  sessionId: string,
): Promise<readonly SessionMediaItem[]> {
  const seq = ctx.sessions.get(sessionId)?.seq
  const cached = caches.catalogue.get(sessionId) as FoldedCatalogue | undefined
  if (cached !== undefined && cached.seq === seq)
    return cached.rows
  const events = await sessionEvents(ctx, sessionId)
  const recent = events.length > MAX_EVENTS
    ? events.slice(events.length - MAX_EVENTS)
    : events
  const rows = foldSessionMedia(recent)
  caches.catalogue.set(sessionId, { seq, rows })
  return rows
}

/**
 * Build the JSON method that lists one session's media history.
 * @param ctx - host plugin context.
 * @param caches - this mount's cache set.
 * @returns the `/sidebar/api` method this layer adds.
 */
export function buildMediaApi(
  ctx: Context,
  caches: MediaCaches = createMediaCaches(),
): {
  'media.list': (payload: unknown) => Promise<MediaListValue>
} {
  return {
    'media.list': async (payload) => {
      const sessionId = requireString(payload, 'sessionId')
      const rows = await catalogueOf(ctx, caches, sessionId)
      return {
        rows: [...rows],
      }
    },
  }
}
