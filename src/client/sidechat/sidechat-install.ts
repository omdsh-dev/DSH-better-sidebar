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
import { OFFICIAL_SIDECHAT_PLUGIN_ID } from './sidechat-official.tsx'

/** One Remote result, structurally (the plugin never imports the Remote package). */
type RemoteResult<T>
  = | { readonly ok: true, readonly value: T }
    | { readonly ok: false, readonly error: { readonly code?: string, readonly message?: string } }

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
  readonly installTarget?: { readonly spec: string, readonly version: string }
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
  listBundles: (options?: { readonly names?: readonly string[] }) => Promise<RemoteResult<readonly BundleInfo[]>>
  installBundle: (spec: string, options?: {
    enabled?: boolean
    expected?: { readonly name: string, readonly version: string }
  }) => Promise<RemoteResult<ChangeResult>>
  setBundleEnabled: (name: string, enabled: boolean) => Promise<RemoteResult<ChangeResult>>
  /** Unload and remove the profile-owned bundle (the prerequisite of a reinstall). */
  removeBundle: (name: string) => Promise<RemoteResult<ChangeResult>>
}

/** The injected client module system's release facts (structural slice). */
interface HostModules {
  readonly manifest?: {
    readonly release?: {
      readonly version?: unknown
    }
  }
}

/** Exact semver only: a tag or range cannot name the release matching the Host. */
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Z.-]+)?(?:\+[0-9A-Z.-]+)?$/i

function exactVersion(value: unknown): string | undefined {
  return typeof value === 'string' && EXACT_VERSION.test(value)
    ? value
    : undefined
}

/**
 * The running DSH release.
 *
 * DSH publishes its client packages (including the official side-chat plugin)
 * at the Host version, and the client boot manifest carries that release
 * identity. Read the parsed manifest from the injected module system first,
 * then the raw boot global that manifest was parsed from.
 */
function hostVersionOf(ctx: Context): string | undefined {
  try {
    const read = ctx.get as unknown as (key: string) => unknown
    const modules = read.call(ctx, 'modules') as HostModules | undefined
    const version = exactVersion(modules?.manifest?.release?.version)
    if (version !== undefined)
      return version
    /* v8 ignore next 3 -- a registry that throws on `get` still has the boot global */
  }
  catch {
    // Fall through to the boot global.
  }
  const boot = (globalThis as { __DSH_BOOT__?: { release?: { version?: unknown } } }).__DSH_BOOT__
  return exactVersion(boot?.release?.version)
}

/**
 * The specs a fresh installation tries, in order.
 *
 * The exact release of the running Host goes first; a host-pinned
 * `installTarget` wins when the catalog lists one for that same release. The
 * `next` tag is the only fallback: `alpha` belongs to an older prerelease line
 * and `latest` still points at 0.2.3-alpha.3, whose client speaks the retired
 * side-chat API and declares no DSH peers, so the Host cannot reject it.
 * Every candidate must resolve to the expected release (enforced by the Host's
 * `expected` option); when none does, the caller reports the failure instead
 * of installing an incompatible shell.
 */
function sidechatSpecs(hostVersion: string, target: BundleInfo['installTarget']): readonly string[] {
  const specs: string[] = []
  const add = (spec: string | undefined): void => {
    if (spec !== undefined && spec !== '' && !specs.includes(spec))
      specs.push(spec)
  }
  if (target !== undefined && target.version === hostVersion)
    add(target.spec)
  add(`${OFFICIAL_SIDECHAT_PLUGIN_ID}@${hostVersion}`)
  add(`${OFFICIAL_SIDECHAT_PLUGIN_ID}@next`)
  return specs
}

/** The outcome the hub renders. */
export type OfficialSidechatEnsure
  /** Installed and enabled: the hub can offer side conversations now. */
  = | { readonly kind: 'ready' }
  /** Installed/enabled in the profile: a page reload loads the client entry. */
    | { readonly kind: 'reload-required' }
  /** Changed in the profile: only an application restart activates it. */
    | { readonly kind: 'restart-required' }
  /** Nothing changed; the message names the step that failed. */
    | { readonly kind: 'failed', readonly message: string }

/** Read the plugin-manager Remote namespace, or undefined when the panel is absent. */
function pluginManagerOf(ctx: Context): PluginManagerRemote | undefined {
  const read = ctx.get as unknown as (key: string) => unknown
  try {
    // The namespace is its own Cordis service (`remote:pluginManager` on
    // DSH 0.4 — the associated service key uses `:` since 0.4), mounted by
    // the Plugins panel client; `get` reaches it without the nested-property
    // inject gate.
    return read.call(ctx, 'remote:pluginManager') as PluginManagerRemote | undefined
    /* v8 ignore next 3 -- a registry that throws on `get` has no plugin manager */
  }
  catch {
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
  if (manager === undefined)
    return { kind: 'failed', message: 'plugin-manager-unavailable' }
  let bundles: readonly BundleInfo[]
  try {
    const listed = await manager.listBundles({})
    if (!listed.ok)
      return { kind: 'failed', message: listed.error.code ?? 'list-failed' }
    bundles = listed.value
  }
  catch (error) {
    return {
      kind: 'failed',
      message: error instanceof Error
        ? error.message
        : String(error),
    }
  }
  const listedBundle = bundles.find(bundle => bundle.name === OFFICIAL_SIDECHAT_PLUGIN_ID)
  const installed = listedBundle?.installed === true
    ? listedBundle
    : undefined
  const hostVersion = hostVersionOf(ctx)
  const installedMismatch = hostVersion !== undefined
    && installed?.version !== undefined
    && installed.version !== hostVersion
  try {
    if (installedMismatch)
      return { kind: 'failed', message: 'incompatible-installed-version' }
    if (installed !== undefined && installed.enabled)
      return { kind: 'ready' }
    const target = listedBundle?.installTarget
    if (installed !== undefined) {
      const enabled = await manager.setBundleEnabled(OFFICIAL_SIDECHAT_PLUGIN_ID, true)
      if (!enabled.ok)
        return { kind: 'failed', message: enabled.error.code ?? 'enable-failed' }
      if (enabled.value.application === 'restart-required')
        return { kind: 'restart-required' }
      if (enabled.value.application === 'failed' || enabled.value.application === 'cancelled') {
        return { kind: 'failed', message: enabled.value.error?.code ?? enabled.value.application }
      }
      return { kind: 'reload-required' }
    }
    const expectedVersion = hostVersion ?? exactVersion(target?.version)
    if (expectedVersion === undefined)
      return { kind: 'failed', message: 'host-version-unavailable' }
    return await installOfficialSidechat(manager, expectedVersion, target)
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

/** Try the Host-version candidates in order; each attempt is pinned by `expected`. */
async function installOfficialSidechat(
  manager: PluginManagerRemote,
  expectedVersion: string,
  target: BundleInfo['installTarget'],
): Promise<OfficialSidechatEnsure> {
  const specs = sidechatSpecs(expectedVersion, target)
  let lastError = 'install-failed'
  for (const spec of specs) {
    const result = await manager.installBundle(spec, {
      enabled: true,
      expected: { name: OFFICIAL_SIDECHAT_PLUGIN_ID, version: expectedVersion },
    })
    if (!result.ok) { lastError = result.error.code ?? 'install-failed'; continue }
    if (result.value.application === 'restart-required')
      return { kind: 'restart-required' }
    if (result.value.application === 'failed' || result.value.application === 'cancelled') {
      lastError = result.value.error?.code ?? result.value.application
      continue
    }
    return { kind: 'reload-required' }
  }
  return { kind: 'failed', message: lastError }
}

/** How the installed official side-chat bundle compares with the running Host release. */
export type OfficialSidechatVersionCheck
  = | { readonly kind: 'unknown' }
    | { readonly kind: 'matching' }
    | { readonly kind: 'mismatch', readonly installed: string, readonly host: string }

/**
 * Read the installed official side-chat bundle's version and compare it with
 * the running Host release.
 *
 * `unknown` covers any read we cannot make (no plugin manager, no boot release,
 * the bundle not installed, a failed listing) — never a reason to prompt.
 * @param ctx - the client context.
 * @returns a mismatch only when both exact versions are known and differ.
 */
export async function officialSidechatVersionOf(ctx: Context): Promise<OfficialSidechatVersionCheck> {
  const manager = pluginManagerOf(ctx)
  const host = hostVersionOf(ctx)
  if (manager === undefined || host === undefined)
    return { kind: 'unknown' }
  try {
    const listed = await manager.listBundles({
      names: [OFFICIAL_SIDECHAT_PLUGIN_ID],
    })
    if (!listed.ok)
      return { kind: 'unknown' }
    const bundle = listed.value.find(item => item.name === OFFICIAL_SIDECHAT_PLUGIN_ID)
    if (bundle?.installed !== true || bundle.version === undefined)
      return { kind: 'unknown' }
    return bundle.version === host
      ? { kind: 'matching' }
      : { kind: 'mismatch', installed: bundle.version, host }
  }
  catch {
    return { kind: 'unknown' }
  }
}

/**
 * Reinstall the official side-chat plugin at the running Host release.
 *
 * A live (HMR) Host refuses `installBundle` for a package the profile already
 * depends on (`already-installed`), so a wrong-version plugin is corrected by
 * removing the installed copy first and then installing the Host release
 * exactly like a fresh install (Host-version candidates with `expected`).
 * @param ctx - the client context.
 * @returns what the caller should tell the user, and whether a reload is due.
 */
export async function reinstallOfficialSidechat(ctx: Context): Promise<OfficialSidechatEnsure> {
  const manager = pluginManagerOf(ctx)
  if (manager === undefined)
    return { kind: 'failed', message: 'plugin-manager-unavailable' }
  try {
    const listed = await manager.listBundles({
      names: [OFFICIAL_SIDECHAT_PLUGIN_ID],
    })
    if (!listed.ok)
      return { kind: 'failed', message: listed.error.code ?? 'list-failed' }
    const bundle = listed.value.find(item => item.name === OFFICIAL_SIDECHAT_PLUGIN_ID)
    if (bundle?.installed !== true)
      return { kind: 'failed', message: 'not-installed' }
    const hostVersion = hostVersionOf(ctx)
    const expectedVersion = hostVersion ?? exactVersion(bundle.installTarget?.version)
    if (expectedVersion === undefined)
      return { kind: 'failed', message: 'host-version-unavailable' }
    const removed = await manager.removeBundle(OFFICIAL_SIDECHAT_PLUGIN_ID)
    if (!removed.ok)
      return { kind: 'failed', message: removed.error.code ?? 'remove-failed' }
    if (removed.value.application === 'failed' || removed.value.application === 'cancelled')
      return { kind: 'failed', message: removed.value.error?.code ?? removed.value.application }
    return await installOfficialSidechat(manager, expectedVersion, bundle.installTarget)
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
