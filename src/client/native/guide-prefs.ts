import { api } from '../api.ts'
import { parsePrefs } from '../prefs.ts'
import type { SidebarStore } from '../state.ts'

type Patch = Record<string, unknown>
type Prefs = ReturnType<typeof parsePrefs>
const GUIDE_PREFS_DEBOUNCE_MS = 200

interface GuidePrefsState {
  queue: Promise<void>
  pendingPatch: Patch | null
  timer?: ReturnType<typeof setTimeout>
  queued: Patch[]
  epoch: number
  settled: number
  burstSettledPatch: Patch | null
}

const states = new WeakMap<SidebarStore, GuidePrefsState>()

function stateFor(store: SidebarStore): GuidePrefsState {
  let state = states.get(store)
  if (!state) {
    state = { queue: Promise.resolve(), pendingPatch: null, queued: [], epoch: 0, settled: 0, burstSettledPatch: null }
    states.set(store, state)
  }
  return state
}

function isRecord(value: unknown): value is Patch {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function mergePatch(base: Patch, patch: Patch): Patch {
  const next = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    const current = next[key]
    next[key] = isRecord(value) ? mergePatch(isRecord(current) ? current : {}, value)
      : Array.isArray(value) ? [...value] : value
  }
  return next
}

function applyGuidePatch(base: Prefs, patch: Patch): Prefs {
  return parsePrefs(mergePatch({ ...base }, patch))
}

export function beginGuidePrefsSync(store: SidebarStore) {
  const { queued, pendingPatch, epoch, settled } = stateFor(store)
  return { active: queued.length > 0 || pendingPatch !== null, epoch, settled }
}

export function applyGuidePrefsSync(store: SidebarStore, incoming: Prefs, token: ReturnType<typeof beginGuidePrefsSync>): Prefs {
  const state = stateFor(store)
  let prefs = incoming
  if ((token.active || token.settled !== state.settled) && state.burstSettledPatch) {
    prefs = applyGuidePatch(prefs, state.burstSettledPatch)
  }
  for (const patch of state.queued) prefs = applyGuidePatch(prefs, patch)
  return state.pendingPatch ? applyGuidePatch(prefs, state.pendingPatch) : prefs
}

export function writeGuidePrefs(store: SidebarStore, patch: Patch): void {
  const state = stateFor(store)
  if (!state.pendingPatch && !state.queued.length) state.burstSettledPatch = null
  const token = ++state.epoch
  state.pendingPatch = mergePatch(state.pendingPatch ?? {}, patch)
  clearTimeout(state.timer)
  state.timer = setTimeout(() => {
    const out = state.pendingPatch
    if (!out) return
    state.pendingPatch = null
    state.queued.push(out)
    state.queue = state.queue.then(async () => {
      try {
        const view = await api.settingsUpdate(out)
        state.settled++
        state.burstSettledPatch = mergePatch(state.burstSettledPatch ?? {}, out)
        if (token === state.epoch && isRecord(view?.value)) {
          store.setPrefs(applyGuidePatch(parsePrefs(view.value), state.burstSettledPatch))
        }
      } catch (error) {
        console.error('start page settings write failed', error)
      } finally {
        state.queued.shift()
      }
    })
  }, GUIDE_PREFS_DEBOUNCE_MS)
  store.setPrefs(applyGuidePatch(store.getPrefs(), patch))
}

/** Persist the full explicit order. */
export function saveGuideOrder(store: SidebarStore, order: readonly string[]): void {
  writeGuidePrefs(store, { guideOrder: [...order] })
}

/** Persist one card's start-page visibility. */
export function setGuideEntryHidden(store: SidebarStore, key: string, hidden: boolean): void {
  // The host deep-merges nested plain objects, so deleting the key from the
  // patch cannot express "shown": the stored true would survive the merge.
  // Send the explicit boolean for the touched key instead. Every reader asks
  // `guideHidden[key] === true`, so the stored false already reads as shown.
  writeGuidePrefs(store, { guideHidden: { [key]: hidden } })
}

/** Persist one Better Sidebar type's feature switch (the sidebar-content state). */
export function setGuideEntryEnabled(store: SidebarStore, descriptorId: string, enabled: boolean): void {
  writeGuidePrefs(store, { tabsEnabled: { [descriptorId]: enabled } })
}

/** Persist the maximum row count. */
export function saveGuideRows(store: SidebarStore, rows: number): void {
  writeGuidePrefs(store, { guideRows: rows })
}
