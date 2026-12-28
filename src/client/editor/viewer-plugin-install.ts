/**
 * One-click install/enable for a recommended viewer plugin through the Host's
 * plugin manager Remote — the same service the host Plugins page uses.
 *
 * The plugin catalog's `install` field is still the source of the copyable
 * terminal command; `installSpec` is the part after `dsh plugin add` that the
 * host manager accepts directly. A bundle that is already installed but
 * disabled is only enabled; a fresh install enables the bundle as it lands.
 * Outcomes stay honest about activation:
 * - `reload-required`: the bundle is installed and selected; this browser page
 *   needs a reload to load the newly installed client entry;
 * - `restart-required`: the Host reports a restart-only composition;
 * - `unavailable`: this Host exposes no plugin manager Remote (or the entry
 *   carries no install spec), so the caller must fall back to the command;
 * - `failed`: the Host refused or the operation failed, with its code/message.
 *
 * The plugin manager Remote is optional and accessed structurally: the plugin
 * never imports the Remote package, and a host without it keeps working.
 */
import type { Context } from '../../shared/context-types.ts'
import type { PluginEntry } from '../shell/plugins-shared.ts'

/** One Remote result, structurally (the plugin never imports the Remote package). */
type RemoteResult<T>
  = | { readonly ok: true, readonly value: T }
    | { readonly ok: false, readonly error: { readonly code?: string, readonly message?: string } }

/** One installed-bundle row (only the fields this flow reads). */
interface BundleInfo {
  readonly name: string
  readonly enabled: boolean
  readonly installed: boolean
}

/** One plugin-manager change result, structurally. */
interface ChangeResult {
  readonly application: 'applied' | 'restart-required' | 'overridden' | 'failed' | 'cancelled'
  readonly error?: { readonly code?: string, readonly diagnostic?: string }
}

/** The client plugin-manager Remote namespace (mounted by the Plugins panel). */
interface PluginManagerRemote {
  /**
   * The `options` object is optional in 0.3.0's declaration, but the Remote
   * gateway counts parameters and rejects a zero-argument call, so callers
   * always pass an argument object.
   */
  listBundles: (options?: { readonly names?: readonly string[] }) => Promise<RemoteResult<readonly BundleInfo[]>>
  installBundle: (spec: string, options?: {
    enabled?: boolean
    expected?: { readonly name: string, readonly version: string }
  }) => Promise<RemoteResult<ChangeResult>>
  setBundleEnabled: (name: string, enabled: boolean) => Promise<RemoteResult<ChangeResult>>
}

/** What the recommendation card should tell the user after one attempt. */
export type ViewerPluginInstallResult
  /** Installed/enabled; reload this page to load the viewer client entry. */
  = | { readonly kind: 'reload-required' }
  /** Installed/enabled; the Host needs an application restart. */
    | { readonly kind: 'restart-required' }
  /** No in-app plugin manager or no install spec: copy the command instead. */
    | { readonly kind: 'unavailable' }
  /** Nothing usable happened; the message is the Host's code/message. */
    | { readonly kind: 'failed', readonly message: string }

/** Read the plugin-manager Remote namespace, or undefined when absent. */
function pluginManagerOf(ctx: Context): PluginManagerRemote | undefined {
  try {
    // The namespace is its own Cordis service (`remote:pluginManager` on
    // DSH 0.4 — the associated service key uses `:` since 0.4); `get` reaches
    // it without the nested-property inject gate.
    const read = ctx.get as unknown as (key: string) => unknown
    const manager = read.call(ctx, 'remote:pluginManager')
    return manager as PluginManagerRemote | undefined
    /* v8 ignore next 3 -- a registry that throws on `get` has no plugin manager */
  }
  catch {
    return undefined
  }
}

/**
 * Whether the recommendation row can offer the in-app Install action instead
 * of the copy-command fallback.
 */
export function viewerPluginInstallAvailable(ctx: Context, entry: PluginEntry): boolean {
  return typeof entry.installSpec === 'string'
    && entry.installSpec.length > 0
    && pluginManagerOf(ctx) !== undefined
}

/** Project one plugin-manager change result into the card's outcome vocabulary. */
function outcomeOf(change: ChangeResult): ViewerPluginInstallResult {
  if (change.application === 'restart-required')
    return { kind: 'restart-required' }
  if (change.application === 'failed' || change.application === 'cancelled') {
    return {
      kind: 'failed',
      message: change.error?.diagnostic ?? change.error?.code ?? change.application,
    }
  }
  // `applied` (live HMR) and `overridden` both leave the freshly installed
  // client entry to be picked up by the next page load.
  return { kind: 'reload-required' }
}

/**
 * Install or enable one recommended viewer plugin.
 * @param ctx - client context carrying the optional plugin-manager Remote.
 * @param entry - matching viewer catalog entry (needs `installSpec`).
 * @returns the activation outcome the caller renders, never a thrown error.
 */
export async function ensureViewerPlugin(ctx: Context, entry: PluginEntry): Promise<ViewerPluginInstallResult> {
  const manager = pluginManagerOf(ctx)
  const spec = entry.installSpec
  if (manager === undefined || typeof spec !== 'string' || spec.length === 0)
    return { kind: 'unavailable' }
  try {
    const listed = await manager.listBundles({
      names: [entry.id],
    })
    if (!listed.ok)
      return { kind: 'failed', message: listed.error.code ?? 'list-failed' }
    const bundle = listed.value.find(item => item.name === entry.id)
    if (bundle?.installed === true) {
      if (bundle.enabled)
        return { kind: 'reload-required' }
      const enabled = await manager.setBundleEnabled(entry.id, true)
      if (!enabled.ok)
        return { kind: 'failed', message: enabled.error.code ?? 'enable-failed' }
      return outcomeOf(enabled.value)
    }
    const installed = await manager.installBundle(spec, { enabled: true })
    if (!installed.ok)
      return { kind: 'failed', message: installed.error.code ?? 'install-failed' }
    return outcomeOf(installed.value)
  }
  catch (error) {
    return {
      kind: 'failed',
      message: error instanceof Error
        ? error.message
        : String(error),
    }
  }
}
