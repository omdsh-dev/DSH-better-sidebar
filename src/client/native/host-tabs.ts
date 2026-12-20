/**
 * The tab types this plugin does NOT own, as the Side card settings inventory
 * lists them.
 *
 * The settings grid is driven by this plugin's own registry
 * (`BetterSidebarService.getTabs()`), so a type the HOST contributes — the
 * built-in terminal, browser and files pages, plus anything a third-party
 * plugin registers into `ctx.sidebarRightTabs` directly — never appeared:
 * the user could not even see that those pages exist, and the grid's count
 * disagreed with what the right column actually offers (#874).
 *
 * Only PAGE types are listed: a type that declares resource globs is a file
 * viewer (the host's document previewers, our own `code` catch-all), and those
 * belong to the viewer inventory rather than this grid.
 *
 * `ctx.sidebarRightTabs.entries()` is the only complete list, and it is
 * READ-ONLY for this plugin: a kind exists exactly while its registrant holds
 * it, the registry has no per-kind visibility switch, and hiding entries at
 * the DOM layer was prototyped and rejected upstream (a hidden kind still
 * opens, and an active-but-hidden tab leaves a blank pane). These rows are
 * therefore an INVENTORY, not a switch — the section labels them as provided
 * by the host / another plugin so the missing toggle is explained instead of
 * looking like a broken feature.
 */
import type { ComponentType } from 'react'
import type { Context } from '../../shared/context-types.ts'
import { isNativeOwnedId } from './guide-ids.ts'

/** One tab type this plugin does not own. */
export interface HostTabEntry {
  /** The kind `openTab` accepts. */
  readonly kind: string
  /** The implementation id that registered the type. */
  readonly providerId: string
  /** Page title in the active language. */
  readonly title: () => string
  /** Guide card glyph, when the type contributes one. */
  readonly icon?: ComponentType<{ size?: number }>
}

/** The catalog face the settings section consumes. */
export interface HostTabCatalog {
  /** Reference-stable snapshot of the registered foreign types. */
  getSnapshot: () => readonly HostTabEntry[]
  /** Observe registry changes. */
  subscribe: (listener: () => void) => () => void
}

/** The slice of the host tab registry this module reads. */
interface HostTabRegistry {
  entries: () => readonly {
    readonly id: string
    readonly kind: string
    readonly title: (address: string) => string
    /** Resource globs; a PAGE type omits them (a viewer type declares them). */
    readonly patterns?: readonly string[]
  }[]
  guide?: () => readonly {
    readonly providerId: string
    readonly kind: string
    readonly title: () => string
    readonly description?: () => string
    readonly icon?: ComponentType<{ size?: number }>
  }[]
  subscribe: (listener: () => void) => () => void
}

const EMPTY: readonly HostTabEntry[] = []

/**
 * The address a page type is opened as. The host mints exactly this for a
 * kind-opened page (a `multiple` type appends its own id), and a page type's
 * `title` is the only title a type WITHOUT a guide card has.
 * @param kind - the type discriminator.
 * @returns the page address.
 */
function pageAddress(kind: string): string {
  return `sidebar://${kind}`
}

/** A type's copy, read without letting host code throw out of a render. */
function copyOf(read: () => string, fallback: string): string {
  try {
    const text = read()
    return text === ''
      ? fallback
      : text
  }
  catch {
    return fallback
  }
}

/** A page type's title: the address the host opens it as is what its title takes. */
function titleOfKind(definition: { kind: string, title: (address: string) => string }): string {
  return copyOf(() => definition.title(pageAddress(definition.kind)), definition.kind)
}

/** One registry snapshot, normalized to the foreign types only. */
function entriesOf(registry: HostTabRegistry | undefined): readonly HostTabEntry[] {
  if (registry === undefined)
    return EMPTY
  let definitions: ReturnType<HostTabRegistry['entries']>
  try {
    definitions = registry.entries()
  }
  catch {
    // An incompatible registry keeps the grid on the plugin's own types.
    return EMPTY
  }
  // Guide cards carry the human-facing copy (title/description/icon) for the
  // types that offer one; a page without a card is titled by its own
  // definition. One card per kind is enough: a provider's several entries are
  // alternative launch parameters, not different pages.
  const cards = new Map<string, NonNullable<ReturnType<NonNullable<HostTabRegistry['guide']>>>[number]>()
  try {
    for (const card of registry.guide?.() ?? []) {
      if (!cards.has(card.kind))
        cards.set(card.kind, card)
    }
  }
  catch {
    // Same best-effort rule as entries(): a missing/broken guide lists types only.
  }
  const rows: HostTabEntry[] = []
  const seen = new Set<string>()
  for (const definition of definitions) {
    // Only PAGE types: the host contract says a page type omits `patterns` and
    // is opened by kind alone, while a type that declares patterns is a file
    // viewer (the host's document previewers, a plugin's `code` catch-all).
    // Viewers belong to the viewer inventory — listing them here would claim
    // the right column offers pages it never opens, and the count would stop
    // describing the sidebar's content.
    if (definition.patterns !== undefined)
      continue
    if (isNativeOwnedId(definition.id) || seen.has(definition.kind))
      continue
    seen.add(definition.kind)
    const card = cards.get(definition.kind)
    rows.push({
      kind: definition.kind,
      providerId: definition.id,
      // A guide card's copy is host code too; route it through the same guard
      // so one broken title cannot take the settings page down.
      title: card === undefined
        ? () => titleOfKind(definition)
        : () => copyOf(card.title, definition.kind),
      ...(card?.icon === undefined
        ? {}
        : { icon: card.icon }),
    })
  }
  return rows
}

/**
 * Create the catalog and wait for the host registry.
 * @param ctx - the client context.
 * @returns the catalog plus the disposer releasing its registry subscription.
 */
export function createHostTabCatalog(ctx: Context): { catalog: HostTabCatalog, dispose: () => void } {
  const listeners = new Set<() => void>()
  let snapshot: readonly HostTabEntry[] = EMPTY
  let registry: HostTabRegistry | undefined
  let unsubscribe: (() => void) | undefined

  const publish = (): void => {
    snapshot = entriesOf(registry)
    for (const listener of listeners) listener()
  }

  const seat = ctx.inject(['sidebarRightTabs'], (injected) => {
    registry = injected.get('sidebarRightTabs') as unknown as HostTabRegistry | undefined
    if (registry === undefined) {
      publish()
      return
    }
    unsubscribe = registry.subscribe(publish)
    publish()
    return () => {
      unsubscribe?.()
      unsubscribe = undefined
      registry = undefined
      publish()
    }
  })

  return {
    catalog: {
      getSnapshot: () => snapshot,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    },
    dispose: () => { void seat.dispose() },
  }
}
