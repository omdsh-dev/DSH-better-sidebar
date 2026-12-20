import type { SidebarPrefs } from '../../shared/prefs-shared.ts'
import type { SidebarStore } from '../shell/state.ts'
/**
 * Markdown reader text size (issue #1153): one persisted size for the rendered
 * preview and one for the editable CodeMirror surface, each 10–32px with a
 * 13px default. The values live in the plugin's own settings blob
 * (`pluginSettings.markdown`), so every markdown tab in every window reads the
 * same store and a reload / reopen restores the choice. This module is
 * imported by both the host header (main bundle) and the lazy editor chunk;
 * both sides only share the store through React props / the settings API.
 */
import { useCallback, useSyncExternalStore } from 'react'
import { api } from '../shell/api.ts'
import { parsePrefs } from '../shell/prefs.ts'

/** Minimum markdown font size, px. */
export const MARKDOWN_FONT_MIN = 10
/** Maximum markdown font size, px. */
export const MARKDOWN_FONT_MAX = 32
/** Default size for both surfaces (px), matching the pre-existing 13px body. */
export const MARKDOWN_FONT_DEFAULT = 13

/**
 * The two independent surfaces named by issue #1153. `live` edits in the
 *  CodeMirror surface, so it shares the editable size.
 */
export type MarkdownFontSurface = 'preview' | 'edit'

/** One persisted size pair. */
export interface MarkdownFontSizes {
  preview: number
  edit: number
}

const SETTINGS_ID = 'markdown'
const PREVIEW_KEY = 'previewFontPx'
const EDIT_KEY = 'editFontPx'

/** Clamp any stored or requested value into the supported 10–32 band. */
export function clampMarkdownFont(value: unknown): number {
  const numeric = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() !== ''
      ? Number(value)
      : Number.NaN
  if (!Number.isFinite(numeric))
    return MARKDOWN_FONT_DEFAULT
  return Math.min(MARKDOWN_FONT_MAX, Math.max(MARKDOWN_FONT_MIN, Math.round(numeric)))
}

/** The persisted pair; absent / malformed entries fall back to 13px each. */
export function markdownFontSizesOf(prefs: SidebarPrefs): MarkdownFontSizes {
  const blob = prefs.pluginSettings[SETTINGS_ID] ?? {}
  return {
    preview: clampMarkdownFont(blob[PREVIEW_KEY] ?? MARKDOWN_FONT_DEFAULT),
    edit: clampMarkdownFont(blob[EDIT_KEY] ?? MARKDOWN_FONT_DEFAULT),
  }
}

/** Size of one surface. */
export function markdownFontSizeOf(prefs: SidebarPrefs, surface: MarkdownFontSurface): number {
  return markdownFontSizesOf(prefs)[surface]
}

/**
 * The store selector used by both the editor and the host header. Returns a
 *  primitive number so `useSyncExternalStore` sees a stable snapshot.
 */
export function useMarkdownFontSize(store: SidebarStore, surface: MarkdownFontSurface): number {
  const subscribe = useCallback((listener: () => void) => store.subscribe(listener), [store])
  const snapshot = useCallback(() => markdownFontSizeOf(store.getPrefs(), surface), [store, surface])
  const serverSnapshot = useCallback(() => MARKDOWN_FONT_DEFAULT, [])
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot)
}

let queue: Promise<void> = Promise.resolve()

/**
 * Persist one surface's new size. The store updates optimistically so every
 *  mounted markdown tab (and the header) follows the click immediately; the
 *  queued write sends the latest pair, and a reply never rolls back a newer
 *  click. Failures are logged and keep the chosen value for this session.
 */
export function setMarkdownFontSize(store: SidebarStore, surface: MarkdownFontSurface, value: number): void {
  const next = clampMarkdownFont(value)
  const prefs = store.getPrefs()
  const current = markdownFontSizesOf(prefs)
  if (current[surface] === next)
    return
  const sizes: MarkdownFontSizes = { ...current, [surface]: next }
  const optimistic: SidebarPrefs = {
    ...prefs,
    pluginSettings: {
      ...prefs.pluginSettings,
      [SETTINGS_ID]: {
        ...(prefs.pluginSettings[SETTINGS_ID] ?? {}),
        [PREVIEW_KEY]: sizes.preview,
        [EDIT_KEY]: sizes.edit,
      },
    },
  }
  store.setPrefs(optimistic)
  queue = queue.then(async () => {
    const latest = store.getPrefs()
    const desired = markdownFontSizesOf(latest)
    const view = await api.settingsUpdate({
      pluginSettings: {
        ...latest.pluginSettings,
        [SETTINGS_ID]: {
          ...(latest.pluginSettings[SETTINGS_ID] ?? {}),
          [PREVIEW_KEY]: desired.preview,
          [EDIT_KEY]: desired.edit,
        },
      },
    })
    const server = parsePrefs(view.value)
    // Keep whatever the store currently holds for the font pair: a newer click
    // may have landed while this request was in flight.
    const now = markdownFontSizesOf(store.getPrefs())
    store.setPrefs({
      ...server,
      pluginSettings: {
        ...server.pluginSettings,
        [SETTINGS_ID]: {
          ...(server.pluginSettings[SETTINGS_ID] ?? {}),
          [PREVIEW_KEY]: now.preview,
          [EDIT_KEY]: now.edit,
        },
      },
    })
  }).catch((error: unknown) => {
    console.error('[dsh-better-sidebar] markdown font settings write failed:', error)
  })
}
