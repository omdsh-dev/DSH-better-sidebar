/**
 * The hub's install/enable action for the official side-chat plugin.
 *
 * Contracts pinned here:
 * 1. VERSION — a fresh install asks for the official side-chat release of the
 *    RUNNING Host (read from the injected module system or the boot graph),
 *    never a compiled-in baseline or the registry's `latest` tag (which points
 *    at the old 0.2.3-alpha.3 shell whose client speaks the retired API and
 *    declares no DSH peers). Every candidate carries the Host's `expected`
 *    pin so a wrong resolution is undone, and when no candidate resolves to
 *    the Host release the caller gets an explicit failure.
 * 2. OUTCOME — a missing bundle is installed with `enabled: true`, an
 *    installed-but-disabled one is only enabled when its version matches the
 *    Host, and a change the Host marks `restart-required` is reported as such
 *    instead of as ready.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { ensureOfficialSidechat, officialSidechatVersionOf, reinstallOfficialSidechat } from '../../src/client/sidechat/sidechat-install.ts'

const PLUGIN = '@deepseek-ai/dsh-client-ui-sidechat'

/** One fake plugin-manager namespace plus the calls it recorded. */
function managerWith(options: {
  bundles?: Array<{
    name: string
    enabled: boolean
    installed: boolean
    version?: string
    installTarget?: { spec: string, version: string }
  }>
  install?: { ok: boolean, application?: string, code?: string }
    | ((spec: string) => { ok: boolean, application?: string, code?: string })
  enable?: { ok: boolean, application?: string, code?: string }
  remove?: { ok: boolean, application?: string, code?: string }
}) {
  const calls = {
    list: [] as Array<{ names?: readonly string[] } | undefined>,
    install: [] as Array<{ spec: string, options?: { enabled?: boolean, expected?: { name: string, version: string } } }>,
    enable: [] as string[],
    remove: [] as string[],
  }
  const reply = (spec: string) => typeof options.install === 'function'
    ? options.install(spec)
    : options.install
  const manager = {
    listBundles: async (listOptions?: { names?: readonly string[] }) => {
      calls.list.push(listOptions)
      return { ok: true as const, value: options.bundles ?? [] }
    },
    installBundle: async (spec: string, installOptions?: { enabled?: boolean, expected?: { name: string, version: string } }) => {
      calls.install.push({
        spec,
        ...(installOptions === undefined
          ? {}
          : { options: installOptions }),
      })
      const response = reply(spec)
      return response?.ok === false
        ? {
            ok: false as const,
            error: { code: response.code ?? 'install-failed' },
          }
        : {
            ok: true as const,
            value: {
              application: (response?.application ?? 'applied') as never,
              ...(response?.code === undefined
                ? {}
                : {
                    error: { code: response.code },
                  }),
            },
          }
    },
    setBundleEnabled: async (name: string) => {
      calls.enable.push(name)
      return options.enable?.ok === false
        ? {
            ok: false as const,
            error: { code: options.enable.code ?? 'enable-failed' },
          }
        : {
            ok: true as const,
            value: { application: (options.enable?.application ?? 'applied') as never },
          }
    },
    removeBundle: async (name: string) => {
      calls.remove.push(name)
      return options.remove?.ok === false
        ? {
            ok: false as const,
            error: { code: options.remove.code ?? 'remove-failed' },
          }
        : {
            ok: true as const,
            value: {
              application: (options.remove?.application ?? 'applied') as never,
              ...(options.remove?.code === undefined
                ? {}
                : {
                    error: { code: options.remove.code },
                  }),
            },
          }
    },
  }
  return { manager, calls }
}

/** A context whose services are the fake plugin manager and optional module system. */
function contextWith(manager: unknown, hostVersion?: string) {
  return {
    get: (key: string) => {
      if (key === 'remote.pluginManager')
        return manager
      if (key === 'modules' && hostVersion !== undefined) {
        return {
          manifest: {
            release: { version: hostVersion },
          },
        }
      }
      return undefined
    },
  } as never
}

afterEach(() => { delete (globalThis as { __DSH_BOOT__?: unknown }).__DSH_BOOT__ })

describe('official side-chat install', () => {
  it('passes an argument object to listBundles (the 0.3 Remote gateway rejects zero arguments)', async () => {
    const { manager, calls } = managerWith({ bundles: [] })
    await ensureOfficialSidechat(contextWith(manager, '0.3.0-rc.2'))
    expect(calls.list).toEqual([{}])
  })

  it('installs the exact official side-chat release of the running Host', async () => {
    const { manager, calls } = managerWith({ bundles: [] })
    await expect(ensureOfficialSidechat(contextWith(manager, '0.3.0-rc.2'))).resolves.toEqual({ kind: 'reload-required' })
    expect(calls.install).toEqual([
      {
        spec: `${PLUGIN}@0.3.0-rc.2`,
        options: {
          enabled: true,
          expected: { name: PLUGIN, version: '0.3.0-rc.2' },
        },
      },
    ])
    expect(calls.enable).toEqual([])
  })

  it('reads the Host release from the boot graph when the module service is absent', async () => {
    ;(globalThis as { __DSH_BOOT__?: unknown }).__DSH_BOOT__ = {
      release: { version: '0.3.0-rc.3' },
    }
    const { manager, calls } = managerWith({ bundles: [] })
    await expect(ensureOfficialSidechat(contextWith(manager))).resolves.toEqual({ kind: 'reload-required' })
    expect(calls.install.map(call => call.spec)).toEqual([`${PLUGIN}@0.3.0-rc.3`])
  })

  it('prefers a host-pinned installTarget for the same release when the catalog offers one', async () => {
    const target = { spec: `link:C:/dsh/packages/sidechat`, version: '0.3.0-rc.2' }
    const { manager, calls } = managerWith({
      bundles: [
        {
          name: PLUGIN,
          enabled: false,
          installed: false,
          installTarget: target,
        },
      ],
    })
    await expect(ensureOfficialSidechat(contextWith(manager, '0.3.0-rc.2'))).resolves.toEqual({ kind: 'reload-required' })
    expect(calls.install).toEqual([
      {
        spec: target.spec,
        options: {
          enabled: true,
          expected: { name: PLUGIN, version: '0.3.0-rc.2' },
        },
      },
    ])
  })

  it('tries the next tag when the exact release is rejected, still pinned to the Host release', async () => {
    const { manager, calls } = managerWith({
      bundles: [],
      install: spec => spec.endsWith('@next')
        ? { ok: true, application: 'applied' }
        : { ok: true, application: 'failed', code: 'incompatible-version' },
    })
    await expect(ensureOfficialSidechat(contextWith(manager, '0.3.0-rc.2'))).resolves.toEqual({ kind: 'reload-required' })
    expect(calls.install.map(call => call.spec)).toEqual([`${PLUGIN}@0.3.0-rc.2`, `${PLUGIN}@next`])
    expect(calls.install.every(call => call.options?.expected?.version === '0.3.0-rc.2')).toBe(true)
  })

  it('fails explicitly and never falls back to latest or alpha when no candidate is compatible', async () => {
    const { manager, calls } = managerWith({
      bundles: [],
      install: { ok: true, application: 'failed', code: 'incompatible-version' },
    })
    await expect(ensureOfficialSidechat(contextWith(manager, '0.3.0-rc.2'))).resolves.toEqual({
      kind: 'failed',
      message: 'incompatible-version',
    })
    expect(calls.install.map(call => call.spec)).toEqual([`${PLUGIN}@0.3.0-rc.2`, `${PLUGIN}@next`])
    for (const forbidden of [
      PLUGIN,
      `${PLUGIN}@latest`,
      `${PLUGIN}@alpha`,
      `${PLUGIN}@0.3.0-rc.1`,
    ]) {
      expect(calls.install.some(call => call.spec === forbidden)).toBe(false)
    }
  })

  it('reports an explicit failure without installing when the running Host version is unknown', async () => {
    const { manager, calls } = managerWith({ bundles: [] })
    await expect(ensureOfficialSidechat(contextWith(manager))).resolves.toEqual({
      kind: 'failed',
      message: 'host-version-unavailable',
    })
    expect(calls.install).toEqual([])
  })

  it('refuses to enable or report ready for an installed version that does not match the Host', async () => {
    for (const enabled of [true, false]) {
      const { manager, calls } = managerWith({
        bundles: [
          {
            name: PLUGIN,
            enabled,
            installed: true,
            version: '0.2.3-alpha.3',
          },
        ],
      })
      await expect(ensureOfficialSidechat(contextWith(manager, '0.3.0-rc.2'))).resolves.toEqual({
        kind: 'failed',
        message: 'incompatible-installed-version',
      })
      expect(calls.enable).toEqual([])
      expect(calls.install).toEqual([])
    }
  })

  it('only enables a matching plugin that is installed but disabled', async () => {
    const { manager, calls } = managerWith({
      bundles: [
        {
          name: PLUGIN,
          enabled: false,
          installed: true,
          version: '0.3.0-rc.2',
        },
      ],
    })
    await expect(ensureOfficialSidechat(contextWith(manager, '0.3.0-rc.2'))).resolves.toEqual({ kind: 'reload-required' })
    expect(calls.enable).toEqual([PLUGIN])
    expect(calls.install).toEqual([])
  })

  it('reports an already-ready plugin without writing anything', async () => {
    const { manager, calls } = managerWith({
      bundles: [
        {
          name: PLUGIN,
          enabled: true,
          installed: true,
          version: '0.3.0-rc.2',
        },
      ],
    })
    await expect(ensureOfficialSidechat(contextWith(manager, '0.3.0-rc.2'))).resolves.toEqual({ kind: 'ready' })
    expect(calls.install).toEqual([])
    expect(calls.enable).toEqual([])
  })

  it('passes a restart-required change through instead of claiming ready', async () => {
    const { manager } = managerWith({
      bundles: [],
      install: { ok: true, application: 'restart-required' },
    })
    await expect(ensureOfficialSidechat(contextWith(manager, '0.3.0-rc.2'))).resolves.toEqual({ kind: 'restart-required' })
  })

  it('reports a refused installation with its code', async () => {
    const { manager, calls } = managerWith({
      bundles: [],
      install: { ok: false, code: 'network' },
    })
    await expect(ensureOfficialSidechat(contextWith(manager, '0.3.0-rc.2'))).resolves.toEqual({
      kind: 'failed',
      message: 'network',
    })
    expect(calls.install).toHaveLength(2)
  })

  it('reports a missing plugin-manager service instead of throwing', async () => {
    await expect(ensureOfficialSidechat(contextWith(undefined))).resolves.toEqual({
      kind: 'failed',
      message: 'plugin-manager-unavailable',
    })
  })
})

describe('official side-chat version check', () => {
  it('reports a mismatch when the installed version differs from the running Host', async () => {
    const { manager, calls } = managerWith({
      bundles: [
        {
          name: PLUGIN,
          enabled: true,
          installed: true,
          version: '0.2.3-alpha.3',
        },
      ],
    })
    await expect(officialSidechatVersionOf(contextWith(manager, '0.3.0-rc.4'))).resolves.toEqual({
      kind: 'mismatch',
      installed: '0.2.3-alpha.3',
      host: '0.3.0-rc.4',
    })
    expect(calls.list).toEqual([
      {
        names: [PLUGIN],
      },
    ])
  })

  it('reports matching when the installed version equals the Host release', async () => {
    const { manager } = managerWith({
      bundles: [
        {
          name: PLUGIN,
          enabled: true,
          installed: true,
          version: '0.3.0-rc.4',
        },
      ],
    })
    await expect(officialSidechatVersionOf(contextWith(manager, '0.3.0-rc.4'))).resolves.toEqual({ kind: 'matching' })
  })

  it('stays unknown when the Host release or the installed version is unavailable', async () => {
    const same = managerWith({
      bundles: [
        {
          name: PLUGIN,
          enabled: true,
          installed: true,
          version: '0.3.0-rc.4',
        },
      ],
    })
    await expect(officialSidechatVersionOf(contextWith(same.manager))).resolves.toEqual({ kind: 'unknown' })
    const missingVersion = managerWith({
      bundles: [
        { name: PLUGIN, enabled: true, installed: true },
      ],
    })
    await expect(officialSidechatVersionOf(contextWith(missingVersion.manager, '0.3.0-rc.4'))).resolves.toEqual({ kind: 'unknown' })
  })

  it('stays unknown when the bundle is not installed or has no plugin manager', async () => {
    const empty = managerWith({ bundles: [] })
    await expect(officialSidechatVersionOf(contextWith(empty.manager, '0.3.0-rc.4'))).resolves.toEqual({ kind: 'unknown' })
    await expect(officialSidechatVersionOf(contextWith(undefined, '0.3.0-rc.4'))).resolves.toEqual({ kind: 'unknown' })
  })
})

describe('official side-chat reinstall', () => {
  it('removes the installed bundle and installs the Host release with its expected pin', async () => {
    const { manager, calls } = managerWith({
      bundles: [
        {
          name: PLUGIN,
          enabled: true,
          installed: true,
          version: '0.2.3-alpha.3',
        },
      ],
    })
    await expect(reinstallOfficialSidechat(contextWith(manager, '0.3.0-rc.4'))).resolves.toEqual({ kind: 'reload-required' })
    expect(calls.remove).toEqual([PLUGIN])
    expect(calls.install).toEqual([
      {
        spec: `${PLUGIN}@0.3.0-rc.4`,
        options: {
          enabled: true,
          expected: { name: PLUGIN, version: '0.3.0-rc.4' },
        },
      },
    ])
  })

  it('stops without installing when removing the old bundle fails', async () => {
    const { manager, calls } = managerWith({
      bundles: [
        {
          name: PLUGIN,
          enabled: true,
          installed: true,
          version: '0.2.3-alpha.3',
        },
      ],
      remove: { ok: false, code: 'permission' },
    })
    await expect(reinstallOfficialSidechat(contextWith(manager, '0.3.0-rc.4'))).resolves.toEqual({
      kind: 'failed',
      message: 'permission',
    })
    expect(calls.install).toEqual([])
  })

  it('reports a failed removal application without installing', async () => {
    const { manager, calls } = managerWith({
      bundles: [
        {
          name: PLUGIN,
          enabled: true,
          installed: true,
          version: '0.2.3-alpha.3',
        },
      ],
      remove: { ok: true, application: 'failed', code: 'stop-profile' },
    })
    await expect(reinstallOfficialSidechat(contextWith(manager, '0.3.0-rc.4'))).resolves.toEqual({
      kind: 'failed',
      message: 'stop-profile',
    })
    expect(calls.install).toEqual([])
  })

  it('refuses to reinstall a bundle that is not installed', async () => {
    const { manager, calls } = managerWith({ bundles: [] })
    await expect(reinstallOfficialSidechat(contextWith(manager, '0.3.0-rc.4'))).resolves.toEqual({
      kind: 'failed',
      message: 'not-installed',
    })
    expect(calls.remove).toEqual([])
  })

  it('fails before removing when the Host version is unknown', async () => {
    const { manager, calls } = managerWith({
      bundles: [
        {
          name: PLUGIN,
          enabled: true,
          installed: true,
          version: '0.2.3-alpha.3',
        },
      ],
    })
    await expect(reinstallOfficialSidechat(contextWith(manager))).resolves.toEqual({
      kind: 'failed',
      message: 'host-version-unavailable',
    })
    expect(calls.remove).toEqual([])
    expect(calls.install).toEqual([])
  })
})
