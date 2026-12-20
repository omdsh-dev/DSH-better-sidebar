import type { SidebarPrefs } from '../shell/prefs.ts'
import type { SidebarStore } from '../shell/state.ts'
/**
 * Local-first, coalesced writes for the start page's own preferences from the
 * guide card's "Reorder" dialog. The settings section has its own
 * revision-guarded queue; this one uses the same revision-free settings route
 * as the editor's plugin-owned settings.
 *
 * The store is the authority for the edit in progress: a press applies before
 * the next render, a burst of presses becomes ONE wire write, and a reply
 * never moves the guide fields this dialog owns backwards. A slow settings
 * route can answer with a document older than the presses it acknowledges —
 * adopting that document wholesale is what made the rows snap back (#1339).
 */
import { api } from '../shell/api.ts'
import { parsePrefs } from '../shell/prefs.ts'

/** One wire write per burst of presses; every extra press only re-arms it. */
const DEBOUNCE_MS = 200

let queue: Promise<void> = Promise.resolve()
/** The coalesced patch of the burst waiting out the debounce. */
let pending: Record<string, unknown> | null = null
let timer: ReturnType<typeof setTimeout> | null = null
/** Increments on every local write; an older burst's reply is stale. */
let generation = 0

/** Whether a wire value is a plain record (the maps the host deep-merges). */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Merge two wire patches the way the host's settings.update merges a plain
 * object: nested plain objects merge recursively, arrays and scalars replace.
 * Used to build the burst's one patch AND to keep a nested-map edit from
 * dropping a sibling key.
 */
function mergeWirePatch(
  target: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const next = { ...target }
  for (const [key, value] of Object.entries(patch)) {
    const current = next[key]
    next[key] = isPlainRecord(current) && isPlainRecord(value)
      ? mergeWirePatch(current, value)
      : value
  }
  return next
}

/** Apply one patch over prefs, deep-merging the nested maps this writer sends. */
function applyPatch(prefs: SidebarPrefs, patch: Record<string, unknown>): SidebarPrefs {
  return parsePrefs(mergeWirePatch(prefs as unknown as Record<string, unknown>, patch))
}

/**
 * Adopt a write reply without undoing the guide fields this writer owns: the
 * reply may predate the press that caused it, so the local values stay
 * authoritative. Everything else in the document is adopted as before.
 */
function adoptReply(value: unknown, local: SidebarPrefs): SidebarPrefs {
  return parsePrefs(mergeWirePatch(parsePrefs(value) as unknown as Record<string, unknown>, {
    guideOrder: local.guideOrder,
    guideHidden: local.guideHidden,
    guideRows: local.guideRows,
    tabsEnabled: local.tabsEnabled,
  }))
}

/** Persist one patch of start-page preferences. */
export function writeGuidePrefs(store: SidebarStore, patch: Record<string, unknown>): void {
  // Local-first: the dialog renders the store, so the row moves on this press
  // and a press that lands before the next render still builds on this one.
  store.setPrefs(applyPatch(store.getPrefs(), patch))

  // Coalesce the burst into one request; a newer press supersedes older
  // replies even when they answer first.
  generation += 1
  pending = pending === null
    ? { ...patch }
    : mergeWirePatch(pending, patch)
  if (timer !== null)
    clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    const out = pending
    pending = null
    if (out === null)
      return
    const mine = generation
    queue = queue.then(async () => {
      const view = await api.settingsUpdate(out)
      // A newer press is already on its way: this reply is history.
      if (mine !== generation)
        return
      const value: unknown = view.value
      // A malformed answer must not reset a well-formed store to the defaults.
      if (value === null || typeof value !== 'object')
        return
      store.setPrefs(adoptReply(value, store.getPrefs()))
    }).catch((error: unknown) => {
      console.error('start page settings write failed', error)
    })
  }, DEBOUNCE_MS)
}

/** Persist the full explicit order. */
export function saveGuideOrder(store: SidebarStore, order: readonly string[]): void {
  writeGuidePrefs(store, {
    guideOrder: [...order],
  })
}

/** Persist one card's start-page visibility. */
export function setGuideEntryHidden(store: SidebarStore, key: string, hidden: boolean): void {
  // The host deep-merges nested plain objects, so deleting the key from the
  // patch cannot express "shown": the stored true would survive the merge.
  // Send the explicit boolean for the touched key instead. Every reader asks
  // `guideHidden[key] === true`, so the stored false already reads as shown.
  writeGuidePrefs(store, {
    guideHidden: { [key]: hidden },
  })
}

/** Persist one Better Sidebar type's feature switch (the sidebar-content state). */
export function setGuideEntryEnabled(store: SidebarStore, descriptorId: string, enabled: boolean): void {
  const current = store.getPrefs().tabsEnabled
  writeGuidePrefs(store, {
    tabsEnabled: { ...current, [descriptorId]: enabled },
  })
}

/** Persist the maximum row count. */
export function saveGuideRows(store: SidebarStore, rows: number): void {
  writeGuidePrefs(store, { guideRows: rows })
}
