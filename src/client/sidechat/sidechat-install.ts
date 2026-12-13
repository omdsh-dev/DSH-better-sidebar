/**
 * Installing and enabling the official side-conversation plugin.
 *
 * The plugin's side chat is the official plugin's surface, so a deployment
 * without it has no side conversations at all. Rather than carrying a second
 * backend (the retired subagent engine), the hub offers one action: install
 * the official bundle with `enabled: true`, or just enable it when it is
 * already installed. Both go through the Host's plugin manager Remote — the
 * same API the Plugins page calls.
 *
 * Outcomes stay honest about what the user must do next: a fresh bundle's
 * client entry is only served after the page reloads, and a profile change the
 * Host marks `restart-required` needs an application restart.
 */
import type { Context } from '../../shared/context-types.ts'
import { OFFICIAL_SIDECHAT_PLUGIN_ID } from './SidechatOfficial.tsx'

/** One Remote result, structurally (the plugin never imports the Remote package). */
type RemoteResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: { readonly code?: string; readonly message?: string } }

/** One installed bundle row, structurally (only the fields read here). */
interface BundleInfo {
  readonly name: string
  readonly enabled: boolean
  readonly installed: boolean
  readonly version?: string
  /**
   * The exact version an on-demand OFFICIAL bundle installs at: the plugin
   * manager pins it to the running Host. A bare package name resolves the
   * registry's `latest` tag instead, which on this alpha line is an OLDER
   * release than the Host the plugin just started on.
   */
  readonly installTarget?: { readonly spec: string; readonly version: string }
}

/** One plugin-manager change result, structurally. */
interface ChangeResult {
  readonly application: 'applied' | 'restart-required' | 'overridden' | 'failed' | 'cancelled'
  readonly error?: { readonly code?: string }
}

/** The client plugin-manager Remote namespace (mounted by the Plugins panel). */
interface PluginManagerRemote {
  /**
   * The `options` object is optional in 0.3.0's declaration, but the Remote
   * gateway counts PARAMETERS and rejects a zero-argument call even when the
   * object is optional ("expected 1 argument(s), got 0"), so callers must pass
   * an empty object.
   */
  listBundles(options?: { readonly names?: readonly string[] }): Promise<RemoteResult<readonly BundleInfo[]>>
  installBundle(spec: string, options?: {
    enabled?: boolean
    expected?: { readonly name: string; readonly version: string }
  }): Promise<RemoteResult<ChangeResult>>
  setBundleEnabled(name: string, enabled: boolean): Promise<RemoteResult<ChangeResult>>
}

/**
 * The official plugin release that matches this plugin's DSH baseline.
 *
 * DSH's alpha line publishes every client package at the HOST version, so the
 * official side-chat plugin version is the peer baseline (kept in step with
 * `engines.dsh` by tests/sidechat-install.spec.ts). The registry's `latest`
 * tag on this line is older than the Host, and a dist-tag spec is not
 * guaranteed to resolve through every mirror, so the exact version goes
 * first and the tags are only fallbacks.
 */
export const OFFICIAL_SIDECHAT_VERSION = '0.3.0-rc.1'

/**
 * The spec a fresh installation asks for.
 *
 * A bare package name resolves the registry's `latest` tag, which on this
 * alpha line is an OLDER release (0.2.3-alpha.3) than the Host that just
 * started — its client would then speak the wrong side-chat API. The `alpha`
 * tag follows the same line as the Host; a host-pinned `installTarget` wins
 * when the catalog offers one, and the bare name is the last resort for a
 * registry that carries neither tag.
 */
const OFFICIAL_SIDECHAT_SPECS = [
  `${OFFICIAL_SIDECHAT_PLUGIN_ID}@${OFFICIAL_SIDECHAT_VERSION}`,
  `${OFFICIAL_SIDECHAT_PLUGIN_ID}@alpha`,
  OFFICIAL_SIDECHAT_PLUGIN_ID,
] as const



/** The outcome the hub renders. */
export type OfficialSidechatEnsure =
  /** Installed and enabled: the hub can offer side conversations now. */
  | { readonly kind: 'ready' }
  /** Installed/enabled in the profile: a page reload loads the client entry. */
  | { readonly kind: 'reload-required' }
  /** Changed in the profile: only an application restart activates it. */
  | { readonly kind: 'restart-required' }
  /** Nothing changed; the message names the step that failed. */
  | { readonly kind: 'failed'; readonly message: string }

/** Read the plugin-manager Remote namespace, or undefined when the panel is absent. */
function pluginManagerOf(ctx: Context): PluginManagerRemote | undefined {
  const read = ctx.get as unknown as (key: string) => unknown
  try {
    // The namespace is its own Cordis service (`remote.pluginManager`),
    // mounted by the Plugins panel client; `get` reaches it without the
    // nested-property inject gate.
    return read.call(ctx, 'remote.pluginManager') as PluginManagerRemote | undefined
    /* v8 ignore next 3 -- a registry that throws on `get` has no plugin manager */
  } catch {
    return undefined
  }
}

/**
 * Install or enable the official side-conversation plugin.
 *
 * An installed-but-disabled bundle is only re-enabled (its files are already
 * in the profile); a missing one is installed with enablement in the same
 * operation, exactly like the Plugins page's "install and enable" path.
 * @param ctx - the client context.
 * @returns what the caller should tell the user, and whether a reload is due.
 */
export async function ensureOfficialSidechat(ctx: Context): Promise<OfficialSidechatEnsure> {
  const manager = pluginManagerOf(ctx)
  if (manager === undefined) return { kind: 'failed', message: 'plugin-manager-unavailable' }
  let bundles: readonly BundleInfo[]
  try {
    const listed = await manager.listBundles({})
    if (!listed.ok) return { kind: 'failed', message: listed.error.code ?? 'list-failed' }
    bundles = listed.value
  } catch (error) {
    return { kind: 'failed', message: error instanceof Error ? error.message : String(error) }
  }
  const installed = bundles.find(bundle => bundle.name === OFFICIAL_SIDECHAT_PLUGIN_ID)
  try {
    if (installed !== undefined && installed.enabled) return { kind: 'ready' }
    const target = installed === undefined ? undefined : installed.installTarget
    if (installed !== undefined) {
      const enabled = await manager.setBundleEnabled(OFFICIAL_SIDECHAT_PLUGIN_ID, true)
      if (!enabled.ok) return { kind: 'failed', message: enabled.error.code ?? 'enable-failed' }
      if (enabled.value.application === 'restart-required') return { kind: 'restart-required' }
      if (enabled.value.application === 'failed' || enabled.value.application === 'cancelled') {
        return { kind: 'failed', message: enabled.value.error?.code ?? enabled.value.application }
      }
      return { kind: 'reload-required' }
    }
    const specs = target === undefined ? OFFICIAL_SIDECHAT_SPECS : [target.spec, ...OFFICIAL_SIDECHAT_SPECS]
    let lastError = 'install-failed'
    for (const spec of specs) {
      const result = await manager.installBundle(spec, { enabled: true })
      if (!result.ok) { lastError = result.error.code ?? 'install-failed'; continue }
      if (result.value.application === 'restart-required') return { kind: 'restart-required' }
      if (result.value.application === 'failed' || result.value.application === 'cancelled') {
        lastError = result.value.error?.code ?? result.value.application
        continue
      }
      return { kind: 'reload-required' }
    }
    return { kind: 'failed', message: lastError }
  } catch (error) {
    return { kind: 'failed', message: error instanceof Error ? error.message : String(error) }
  }
}
