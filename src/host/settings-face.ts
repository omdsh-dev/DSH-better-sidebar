/**
 * Live settings face binding for `dsh-better-sidebar`: identifies this plugin's
 * own Loader row, opts out of the native auto-form, checks mutual exclusion
 * with `aionui-panel`, and gates the model-facing `sidebar_open` tool on the
 * `agentOpenTools` preference.
 */
import type { Context } from '../shared/context-types.ts'
import type { SidebarPrefs } from './config.ts'
import type { AgentOpenRegistry } from './routes/agent-opens.ts'
import { SIDEBAR_PREFS_DEFAULTS } from './config.ts'
import { registerOpenTool } from './routes/agent-opens.ts'
import { sessionCwdOf } from './session-cwd.ts'

/** The npm package name of this plugin, exactly as its Loader row declares it. */
const SIDEBAR_PACKAGE_NAME = 'dsh-better-sidebar'

/**
 * Profile entry id of the sibling `dsh-web-ui` right panel this sidebar yields
 * to when it is the active provider. Kept as a literal: it is that plugin's
 * own mount choice, not a contract this plugin can derive.
 */
const AIONUI_PANEL_ENTRY = 'aionui-panel'

/**
 * The live face of the side card settings namespace, bound to the settings
 * service when it is mounted. The DSH settings RPC domain only serves
 * allowlisted namespaces (api-proxy exposedNamespaces), so the client reads
 * and writes THIS namespace through the plugin's own fenced /sidebar routes,
 * which call the seam in-process — no configuration-client gate involved.
 */
export interface SidebarSettingsFace {
  /** The current resolved value + revision (undefined while the settings service is absent). */
  get: () => { value?: unknown, revision?: number }
  /**
   * Whether the dsh-web-ui family's aionui-panel has been selected as the
   * right-panel provider (the `aionui-panel` settings namespace resolves
   * `rightPanel: 'aionui-panel'`). While true the sidebar must not mount —
   * the two right panels are mutually exclusive. False when the namespace is
   * absent (no aionui installed) or the provider is anything else.
   */
  externalDisable: () => boolean
  /** Merge a patch (revision-guarded) and return the fresh resolved view. */
  update: (patch: Record<string, unknown>, expectedRevision?: number) => Promise<{ value?: unknown, revision?: number }>
}

/**
 * The Loader entry id of this plugin's own row.
 *
 * DSH 0.1.7 addresses settings forms by profile entry id, and that id is a
 * mount choice rather than a package property: this bundle's patch uses
 * `better-sidebar`, while an aggregate bundle mounts the same package under
 * its own id. The row is therefore identified by the package name plus fiber
 * identity, with an enabled same-name row as the fallback for the moment
 * before the fiber is attached.
 * @param ctx - the plugin's own context.
 * @returns the row's configured id, or undefined when no row can be identified.
 */
export function ownEntryId(ctx: Context): string | undefined {
  let fallback: string | undefined
  try {
    for (const entry of ctx.loader.entries()) {
      const id = entry.options.id
      if (entry.options.name !== SIDEBAR_PACKAGE_NAME || typeof id !== 'string' || id === '')
        continue
      if (entry.fiber === ctx.fiber)
        return id
      if (entry.disabled !== true && fallback === undefined)
        fallback = id
    }
  }
  catch {
    // A loader that does not expose its entries leaves the settings face
    // absent; the client keeps the schema defaults, which is also what a
    // deployment without the settings service does.
    return undefined
  }
  return fallback
}

/** The internal route reads both rows together; the exported face stays unchanged. */
interface BoundFace extends SidebarSettingsFace {
  getForClient: () => { value?: unknown, revision?: number, externalDisable: boolean }
  readPrefs: () => CluePrefs
}

type CluePrefs = Pick<SidebarPrefs, 'clueSourcesEnabled' | 'agentOpenTools'>
type LiveCluePrefs = { [K in keyof CluePrefs]: { get: () => CluePrefs[K] } }

export interface BoundSettingsFace {
  getSettings: () => BoundFace | undefined
  readPrefs: () => CluePrefs
  disposeOpenTools: () => void
}

/**
 * Bind the settings service (when present) and synchronize the `agentOpenTools`
 * gate on mount and on every settings read/update.
 */
export function bindSidebarSettingsFace(
  ctx: Context,
  agentOpenRegistry: AgentOpenRegistry,
): BoundSettingsFace {
  let settingsFace: BoundFace | undefined
  let openToolsDisposers: (() => void) | null = null

  // DSH 0.1.7 replaced the registrable settings namespace with a forms
  // service over the profile's own entries: a form is addressed by the plugin
  // ROW's Loader entry id, its schema is this module's exported `Config`, and
  // its value is the live fiber config. The client still reaches the
  // preferences through the plugin's own fenced routes
  // ('settings.get'/'settings.update'), which now call `describe`/`update`.
  // Deployments without a settings service simply never fill the face and the
  // client falls back to the schema defaults.
  // The model-facing `sidebar_open` tool is gated on the side-card setting
  // `agentOpenTools` (default off): nothing is injected until the user turns
  // the feature on; turning it off mid-session unregisters the tool.
  ctx.inject(['settings'], (sctx) => {
    // The form is the plugin ROW, so the id is whatever mounted this package:
    // this bundle's patch uses `better-sidebar`, an aggregate bundle mounts
    // the same package under its own id. A row the loader cannot identify has
    // no form, so the face stays absent and the client keeps the defaults.
    const ns = ownEntryId(ctx)
    if (ns === undefined) {
      ctx.logger?.warn?.('dsh-better-sidebar: no loader row for this package; Side card preferences stay at defaults')
      return
    }
    // The plugin ships its own Side card settings section, so the native
    // auto-form is opted out — otherwise Settings would render the same ~30
    // preference fields twice. The policy does not affect reads or writes.
    ctx.effect(
      () => sctx.settings.configure({ auto: false }, ctx.fiber),
      'dsh-better-sidebar: settings page policy',
    )
    const describe = () => sctx.settings.describe({ redactSecrets: true })
    const viewOf = (rows = describe()): { value?: unknown, revision?: number } => {
      const descriptor = rows.find(candidate => candidate.ns === ns)
      return descriptor === undefined
        ? { value: undefined, revision: undefined }
        : { value: descriptor.value, revision: descriptor.revision }
    }
    // Mutual exclusion with the dsh-web-ui family right panel: the aionui
    // panel's provider choice (`aionui-panel.rightPanel`) is the authority.
    // While it resolves to 'aionui-panel', this sidebar must not mount. A form
    // is addressed by its owner's profile entry id, which for that plugin is
    // the string its pre-0.1.7 section already used; absent row (no aionui
    // installed) = not disabled.
    const externalDisable = (rows = describe()): boolean => {
      const descriptor = rows.find(candidate => candidate.ns === AIONUI_PANEL_ENTRY)
      const value = descriptor?.value as { rightPanel?: unknown } | undefined
      return value?.rightPanel === 'aionui-panel'
    }
    // The model-facing open tool is gated on `agentOpenTools`
    // (default off): nothing is injected until the user turns the feature
    // on, and turning it off mid-session unregisters the tool and drops the
    // queued (undelivered) open requests. Already-delivered opens keep their
    // tabs — the tools' only lever is the queue, not the rendered state.
    const prefsOf = (view: { value?: unknown } = viewOf()): SidebarPrefs => {
      const value = view.value
      return value !== null && typeof value === 'object'
        ? value as SidebarPrefs
        : SIDEBAR_PREFS_DEFAULTS
    }
    /**
     * The live `agentOpenTools` switch from an already-read view, or
     * `undefined` when the form is absent or unreadable right now. The host's
     * settings service only lists entries whose fiber is ACTIVE, so a row
     * missing from `describe()` is a NORMAL state
     * during (re)mount and live-commit windows; a thrown read is the same
     * unknown. `prefsOf()` maps that absence to the schema default (`false`),
     * which is right for consumers but WRONG for this gate: it would read
     * "unknown" as "the user turned the tool off" and unregister a live tool
     * mid-session (issue #951). Only an explicit boolean is a user decision.
     */
    const openToolsSettingOf = (view: { value?: unknown }): boolean | undefined => {
      const value = view.value
      if (value === null || typeof value !== 'object')
        return undefined
      const flag = (value as { agentOpenTools?: unknown }).agentOpenTools
      return typeof flag === 'boolean'
        ? flag
        : undefined
    }
    const syncOpenToolsGate = (view: { value?: unknown } | undefined): void => {
      const enabled = view === undefined
        ? undefined
        : openToolsSettingOf(view)
      // Unknown (absent row / failed read) keeps the current registration.
      // Explicit false unregisters once: the null guard also makes repeated
      // syncs idempotent (no double-registration, no second disposal).
      if (enabled === true) {
        if (openToolsDisposers === null) {
          openToolsDisposers = registerOpenTool(
            ctx,
            agentOpenRegistry,
            sessionId => sessionCwdOf(ctx, sessionId),
            prefsOf,
          )
        }
      }
      else if (enabled === false && openToolsDisposers !== null) {
        openToolsDisposers()
        openToolsDisposers = null
        agentOpenRegistry.drainAll()
      }
    }
    /**
     * Read the form once and reconcile the open-tool gate from that same
     * snapshot (#1475: a single get/update must not describe twice). A failed
     * read is "unknown" for the gate so a live registration is kept (#951),
     * while the error still reaches the caller as before.
     */
    const readViewAndSync = (rows = describe()): { value?: unknown, revision?: number } => {
      const view = viewOf(rows)
      syncOpenToolsGate(view)
      return view
    }
    // First-turn injection needs neither a revision nor other plugins' forms.
    // Read the same volatile references as the host, never a cached snapshot.
    const readPrefs = (): CluePrefs => {
      const live = ctx.fiber.effectiveConfig as LiveCluePrefs | undefined
      if (!live || ctx.fiber.signal.aborted)
        return SIDEBAR_PREFS_DEFAULTS
      const value = {
        clueSourcesEnabled: live.clueSourcesEnabled.get(),
        agentOpenTools: live.agentOpenTools.get(),
      }
      syncOpenToolsGate({ value })
      return value
    }
    const refreshOpenToolsGate = (): void => {
      let view: { value?: unknown, revision?: number } | undefined
      try {
        view = viewOf()
      }
      catch {
        view = undefined
      }
      syncOpenToolsGate(view)
    }
    settingsFace = {
      // Two triggers cover what the 0.1.6 namespace watch used to: the
      // plugin's own writes flow through `update`, and the client re-reads
      // this face on every `settings/document-updated` push. (The host emits
      // that event on the settings service's own context, which is not an
      // ancestor of this plugin's fiber, so a listener here would never run.)
      get: () => readViewAndSync(),
      readPrefs,
      externalDisable: () => externalDisable(),
      getForClient: () => {
        const rows = describe()
        return {
          ...readViewAndSync(rows),
          externalDisable: externalDisable(rows),
        }
      },
      update: async (patch, expectedRevision) => {
        await sctx.settings.update(ns, patch, expectedRevision)
        // The write IS the user's decision landing; re-read now instead of
        // waiting for some later `settings.get` to happen to run (issue #951).
        return readViewAndSync()
      },
    }
    refreshOpenToolsGate()
    // The row is addressable only after the loader mounts it, so the
    // injection-time sync above ran before the user's value could be read
    // (issue #951: the first turn after a restart missed the tool).
    void Promise.resolve(ctx.loader?.await?.()).then(() => {
      refreshOpenToolsGate()
    })
  })

  return {
    getSettings: () => settingsFace,
    readPrefs: () => settingsFace?.readPrefs() ?? SIDEBAR_PREFS_DEFAULTS,
    disposeOpenTools: () => {
      openToolsDisposers?.()
      openToolsDisposers = null
    },
  }
}
