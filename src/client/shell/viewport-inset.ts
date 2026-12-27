/**
 * How many CSS pixels at the top of the viewport the DESKTOP SHELL paints its
 * native window controls over (minimize / maximize / close).
 *
 * Why this exists: on Windows the shell enables Electron's `titleBarOverlay`,
 * which draws those buttons OVER the page and takes every pointer event in
 * that band before it can reach the DOM. A floating surface pinned to the
 * viewport top therefore loses its whole title bar: the close button looks
 * dead while `document.elementFromPoint` still answers it (the two-point
 * bisection in issue #805 measured the same mechanism for the mermaid zoom
 * toolbar; the Tasks detail window is the same bug one component over).
 *
 * Two read-only shell measurements feed the inset: the standard Window
 * Controls Overlay geometry (native titleBarOverlay buttons) and the host
 * frame's own top-clearance token when the desktop shell paints its caption
 * row in the page (Windows `html[data-windows-titlebar]`; macOS traffic
 * lights). No preference, no settings row, no URL stamp, no shell-supplied
 * service, and nothing is written to the DOM — the previous configurable
 * "title-bar strip" was removed in #430 because it had grown five sources and
 * zero consumers; these are read-only measurements with three real consumers.
 */
import { useSyncExternalStore } from 'react'

/** The slice of `navigator.windowControlsOverlay` this module needs. */
export interface WindowControlsOverlayLike {
  readonly visible: boolean
  getTitlebarAreaRect: () => {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }
  addEventListener: (type: 'geometrychange', listener: () => void) => void
  removeEventListener: (type: 'geometrychange', listener: () => void) => void
}

function overlayOf(navigatorLike: Navigator | undefined): WindowControlsOverlayLike | undefined {
  const candidate = (navigatorLike as
    | (Navigator & { windowControlsOverlay?: WindowControlsOverlayLike })
    | undefined)?.windowControlsOverlay
  return candidate ?? undefined
}

/**
 * The safe gap below the native control band.
 *
 * `y + height` rather than `height` alone: the rect names the title-bar AREA,
 * so its bottom edge is the first pixel the page can own (the two coincide on
 * Windows, where `y` is 0, but a shell may inset the band).
 *
 * Everything unusable collapses to 0 — no API, `visible: false` (headless
 * Chromium and some macOS builds expose the interface with no overlay), a
 * zero-height band, or a throwing call. 0 keeps plain browsers and web
 * profiles exactly as they were.
 */
function computeInset(candidate: WindowControlsOverlayLike | undefined): number {
  if (candidate === undefined)
    return 0
  try {
    if (candidate.visible !== true)
      return 0
    const rect = candidate.getTitlebarAreaRect()
    const top = Math.round(rect.y + rect.height)
    return Number.isFinite(top) && top > 0
      ? top
      : 0
  }
  catch {
    return 0
  }
}

/** Parse one CSS pixel length (custom properties arrive as their computed token text). */
function parsePixelValue(raw: string): number | undefined {
  const match = /^\s*(-?\d+(?:\.\d+)?)px\s*$/.exec(raw)
  if (match === null)
    return undefined
  const value = Number.parseFloat(match[1]!)
  return Number.isFinite(value) && value > 0
    ? Math.round(value)
    : undefined
}

/**
 * The host frame's reserved top strip from the tokens it publishes on <html>.
 *
 * The Windows desktop shell draws its own caption row in the page rather than
 * through Electron's Window Controls Overlay: `html[data-windows-titlebar]`
 * (height `--dsh-windows-titlebar-height`) pads the AppFrame below the row and
 * publishes the clearance as `--dsh-frame-top-clearance`. macOS does the same
 * for its traffic lights (`--dsh-frame-top-clearance: 48px`). Reading the
 * computed clearance (with the Windows caption height as a fallback) keeps a
 * maximized floating window's title bar, restore and close controls below that
 * strip even when `navigator.windowControlsOverlay` is absent or reports no
 * overlay. Fullscreen hides the shell chrome, so the strip collapses to 0.
 */
function readHostChromeInset(): number {
  if (typeof document === 'undefined')
    return 0
  const root = document.documentElement
  if (root === null || root.hasAttribute('data-fullscreen'))
    return 0
  try {
    const style = getComputedStyle(root)
    const clearance = parsePixelValue(style.getPropertyValue('--dsh-frame-top-clearance'))
    if (clearance !== undefined)
      return clearance
    const caption = parsePixelValue(
      style.getPropertyValue('--dsh-windows-titlebar-height')
      || root.style.getPropertyValue('--dsh-windows-titlebar-height'),
    )
    return caption ?? 0
  }
  catch {
    return 0
  }
}

function totalInset(candidate: WindowControlsOverlayLike | undefined): number {
  if (typeof document !== 'undefined' && document.documentElement?.hasAttribute('data-fullscreen') === true)
    return 0
  return Math.max(computeInset(candidate), readHostChromeInset())
}

let source: WindowControlsOverlayLike | undefined
// A number, not an object: the change check below is then a value comparison,
// so an unchanged band never wakes the consumers.
let snapshot = 0
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function reread(): void {
  const next = totalInset(source)
  if (next === snapshot)
    return
  snapshot = next
  emit()
}

// Probe at module evaluation, not on the first subscriber: `useSyncExternalStore`
// reads the snapshot before it subscribes, so a lazy mount would paint the
// first frame at the unsafe position and then jump the window down.
if (typeof navigator !== 'undefined') {
  source = overlayOf(navigator)
  source?.addEventListener('geometrychange', reread)
}
snapshot = totalInset(source)

// Some Electron builds expose the overlay without firing `geometrychange` on
// maximize / restore; a resize is the same event in practice. Event-driven, so
// it costs nothing while idle (unlike the polling the steady-state rules guard).
if (typeof window !== 'undefined') {
  window.addEventListener('resize', reread)
}

// Desktop preload stamps the caption/platform/fullscreen attributes and height
// token on <html> (and flips data-fullscreen on native fullscreen). Watch just
// those attributes so a chrome change lifts maximized windows immediately;
// idle cost is zero because there is no polling.
if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined' && document.documentElement !== null) {
  const observer = new MutationObserver(reread)
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: [
      'data-fullscreen',
      'data-platform',
      'data-windows-titlebar',
      'style',
    ],
  })
}

/** The current inset in CSS pixels (0 when there is none). */
export function getViewportInset(): number {
  return snapshot
}

/** Subscribe to geometry changes; returns the disposer. */
export function subscribeViewportInset(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Swap the overlay source (tests). `undefined` = no overlay API. */
export function setViewportInsetSourceForTests(
  next: WindowControlsOverlayLike | undefined,
): void {
  source?.removeEventListener('geometrychange', reread)
  source = next
  reread()
  next?.addEventListener('geometrychange', reread)
}

/** React consumer: the inset, re-rendering only when the shell band changes. */
export function useViewportInsetTop(): number {
  return useSyncExternalStore(subscribeViewportInset, getViewportInset, getViewportInset)
}
