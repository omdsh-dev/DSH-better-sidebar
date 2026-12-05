/**
 * The "last side chat of this main session" hint.
 *
 * It lives in its own module, not in `SideChatView.tsx`, because the plugin
 * service publishes `forgetSidechatThread` (a consumer that retires a thread
 * needs to drop the hint too), and a service module importing a React page would
 * pull the whole view into the service graph.
 *
 * The store is the client's own localStorage key space. A denied or full write
 * keeps the in-memory binding: reattaching within this page still works, only a
 * reload loses it.
 */

/** Where the last side-chat thread of each main session is remembered. */
export const LAST_THREAD_KEY = 'dsh-sidebar:v1:sidechat-thread'

/**
 * How many sessions keep their remembered thread. The map lives for the life of
 * the page and is serialised WHOLE, so it needs both a bound (LRU: the least
 * recently bound session is forgotten) and a write that is coalesced instead of
 * re-serialising the map on every bind.
 */
const LAST_THREAD_MAX = 32

/** The in-memory mirror of {@link LAST_THREAD_KEY}. */
const lastThreadBySession = new Map<string, string>()

/** Whether the localStorage mirror has been read into the map yet. */
let lastThreadsLoaded = false

/** Pending coalesced write of {@link LAST_THREAD_KEY} (undefined = none). */
let lastThreadsWrite: number | undefined

/**
 * Write the whole map once the binds stop coming. A thread switch binds two or
 * three ids in a row (mint, switch, reattach); serialising per bind was pure
 * churn for a value nothing reads back mid-page.
 */
function scheduleLastThreadsWrite(): void {
  if (lastThreadsWrite !== undefined) window.clearTimeout(lastThreadsWrite)
  lastThreadsWrite = window.setTimeout(() => {
    lastThreadsWrite = undefined
    try {
      localStorage.setItem(LAST_THREAD_KEY, JSON.stringify(Object.fromEntries(lastThreadBySession)))
    } catch {
      // A full or denied storage keeps the in-memory binding.
    }
  }, 200)
}

/** Read the legacy last-thread hint for external consumers. It is deliberately
 *  NOT a restore authority: native/sidechat-bindings stores each occurrence's
 *  exact thread, whereas a per-session hint collapses every tab onto one. */
function loadLastThreads(): void {
  if (lastThreadsLoaded) return
  lastThreadsLoaded = true
  try {
    const raw = localStorage.getItem(LAST_THREAD_KEY)
    if (raw === null) return
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return
    for (const [sessionId, threadId] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof threadId === 'string') lastThreadBySession.set(sessionId, threadId)
    }
  } catch {
    // No storage (or unreadable JSON): nothing was remembered.
  }
}

/** The thread a session last used (the shared page's reattach hint). */
export function lastSidechatThread(sessionId: string): string | undefined {
  loadLastThreads()
  return lastThreadBySession.get(sessionId)
}

/** Remember the side-chat thread a session is bound to (also across reloads). */
export function rememberSidechatThread(sessionId: string, threadId: string): void {
  loadLastThreads()
  if (lastThreadBySession.get(sessionId) === threadId) return
  // delete + set: a Map keeps an existing key's position otherwise, and the
  // cap below drops from the front.
  lastThreadBySession.delete(sessionId)
  lastThreadBySession.set(sessionId, threadId)
  while (lastThreadBySession.size > LAST_THREAD_MAX) {
    const oldest = lastThreadBySession.keys().next()
    if (oldest.done === true) break
    lastThreadBySession.delete(oldest.value)
  }
  scheduleLastThreadsWrite()
}

/**
 * Drop the remembered thread of one session.
 *
 * For consumers that retire a side-chat thread themselves: without this, the
 * shared page's reattach would hand the retired thread back on the next open,
 * which is exactly what a "one ask at a time" workflow must avoid. Only the
 * hint is cleared — the thread itself, its log and its archive state are not
 * touched.
 * @param sessionId - main session whose hint should be dropped.
 */
export function forgetSidechatThread(sessionId: string): void {
  loadLastThreads()
  if (!lastThreadBySession.delete(sessionId)) return
  scheduleLastThreadsWrite()
}
