/**
 * The HOST tab kind of the plugin's own Side Chat page. It is namespaced so a
 * third-party side-chat plugin can keep the host's plain `sidechat` kind — the
 * host allows only one extension implementation per kind, and a bare `sidechat`
 * would make the two plugins collide at registration time.
 */
export const SIDECHAT_NATIVE_KIND = 'dsh-better-sidebar:sidechat'

/**
 * The plugin-side tab type of the same page (the descriptor id). A binding
 * lookup only knows the HOST kind, so a restored record must map back to this
 * for the descriptor lookup, close hook and dedupe predicate to match.
 */
export const SIDECHAT_TAB_TYPE = 'sidechat'

/** Durable thread identity for native side-chat occurrences. The host persists
 * contentId, but not navigation.params. Never restore by tab1 or session-last:
 * both can name a different conversation after a new tab/layout is created. */
export const SIDECHAT_BINDINGS_KEY = 'dsh-sidebar:v1:native-sidechat-bindings'

/** The host page address prefix of an independent side-chat occurrence. */
export const SIDECHAT_CONTENT_PREFIX = `sidebar://${SIDECHAT_NATIVE_KIND}/`

/**
 * The bare kind and its page prefix from before the namespacing. A tab
 * persisted by an older release still resolves through its own binding until
 * the reader closes it — the record is theirs, not garbage to drop.
 */
const LEGACY_SIDECHAT_KIND = 'sidechat'
const LEGACY_SIDECHAT_PREFIX = 'sidebar://sidechat/'

/**
 * Whether a native tab is an independent side-chat page. The shared page's
 * contentId is exactly the kind's own address; only the multi-page mode appends
 * a random occurrence id. Bindings are meaningless for the shared page: its
 * state is the session's last/newest thread, not an occurrence identity.
 * @param kind - the host tab kind.
 * @param contentId - the host page identity.
 * @returns true for one multi-page side-chat occurrence.
 */
export function isSidechatOccurrence(kind: string, contentId: string | undefined): boolean {
  // The legacy bare kind is still accepted: a tab persisted before the namespaced
  // kind existed keeps resolving through its own binding until it is closed.
  if (contentId === undefined) return false
  const namespaced = (kind === SIDECHAT_NATIVE_KIND && contentId.startsWith(SIDECHAT_CONTENT_PREFIX))
  const legacy = kind === LEGACY_SIDECHAT_KIND && contentId.startsWith(LEGACY_SIDECHAT_PREFIX)
  return namespaced || legacy
}

const MAX_BINDINGS = 512

export interface SidechatBinding {
  sessionId: string
  contentId: string
  threadId: string
  title: string
}

/** Only identity and a display label are persisted; never transcripts/drafts. */
export function createSidechatBindings() {
  const rows = new Map<string, SidechatBinding>()
  const keyOf = (sessionId: string, contentId: string): string => JSON.stringify([sessionId, contentId])
  let loaded = false
  const trim = (): void => {
    while (rows.size > MAX_BINDINGS) rows.delete(rows.keys().next().value!)
  }
  const load = (): void => {
    if (loaded) return
    loaded = true
    try {
      const value: unknown = JSON.parse(localStorage.getItem(SIDECHAT_BINDINGS_KEY) ?? '[]')
      if (!Array.isArray(value)) return
      for (const row of value.slice(-MAX_BINDINGS)) {
        if (row === null || typeof row !== 'object') continue
        const { sessionId, contentId, threadId, title } = row as Partial<SidechatBinding>
        if (typeof sessionId !== 'string' || !sessionId || typeof contentId !== 'string'
          || !(contentId.startsWith(SIDECHAT_CONTENT_PREFIX) || contentId.startsWith(LEGACY_SIDECHAT_PREFIX))
          || typeof threadId !== 'string'
          || !threadId || typeof title !== 'string') continue
        rows.set(keyOf(sessionId, contentId), { sessionId, contentId, threadId, title })
      }
    } catch { /* Denied/corrupt storage must not prevent new conversations. */ }
  }
  const save = (): void => {
    trim()
    try { localStorage.setItem(SIDECHAT_BINDINGS_KEY, JSON.stringify([...rows.values()])) } catch { /* best effort */ }
  }
  return {
    get(sessionId: string, contentId: string): SidechatBinding | undefined {
      load()
      return rows.get(keyOf(sessionId, contentId))
    },
    set(sessionId: string, contentId: string, threadId: string, title: string): void {
      load()
      const key = keyOf(sessionId, contentId)
      const previous = rows.get(key)
      if (previous?.threadId === threadId && previous.title === title) return
      rows.delete(key)
      rows.set(key, { sessionId, contentId, threadId, title })
      save()
    },
    delete(sessionId: string, contentId: string): void {
      load()
      if (rows.delete(keyOf(sessionId, contentId))) save()
    },
  }
}
