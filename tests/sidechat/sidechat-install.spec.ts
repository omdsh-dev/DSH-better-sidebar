/**
 * The hub's install/enable action for the official side-chat plugin.
 *
 * Two contracts are pinned here:
 * 1. VERSION — the spec asks for the plugin release of this plugin's DSH
 *    baseline, not a bare name. Every Client package on the alpha line is
 *    published at the HOST version, and the registry's `latest` tag on this
 *    line is an OLDER release whose client speaks a different side-chat API
 *    (`sessions.fork` instead of the `sidechat` Remote). The constant is kept
 *    in step with `engines.dsh`.
 * 2. OUTCOME — a missing bundle is installed with `enabled: true`, an
 *    installed-but-disabled one is only enabled, and a change the Host marks
 *    `restart-required` is reported as such instead of as ready.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ensureOfficialSidechat, OFFICIAL_SIDECHAT_VERSION } from '../../src/client/sidechat/sidechat-install.ts'

const PLUGIN = '@deepseek-ai/dsh-client-ui-sidechat'

/** The DSH baseline this build declares. */
function dshEngines(): string {
  const pkg = JSON.parse(readFileSync(resolve(__dirname, '../../package.json'), 'utf8')) as { engines: { dsh: string } }
  return pkg.engines.dsh
}

/** One fake plugin-manager namespace plus the calls it recorded. */
function managerWith(options: {
  bundles?: Array<{ name: string; enabled: boolean; installed: boolean; version?: string }>
  install?: { ok: boolean; application?: string; code?: string }
  enable?: { ok: boolean; application?: string; code?: string }
}) {
  const calls = {
    list: [] as Array<{ names?: readonly string[] } | undefined>,
    install: [] as Array<{ spec: string; options?: { enabled?: boolean } }>,
    enable: [] as string[],
  }
  const manager = {
    listBundles: async (listOptions?: { names?: readonly string[] }) => {
      calls.list.push(listOptions)
      return { ok: true as const, value: options.bundles ?? [] }
    },
    installBundle: async (spec: string, installOptions?: { enabled?: boolean }) => {
      calls.install.push({ spec, ...(installOptions === undefined ? {} : { options: installOptions }) })
      return options.install?.ok === false
        ? { ok: false as const, error: { code: options.install.code ?? 'install-failed' } }
        : { ok: true as const, value: { application: (options.install?.application ?? 'applied') as never } }
    },
    setBundleEnabled: async (name: string) => {
      calls.enable.push(name)
      return options.enable?.ok === false
        ? { ok: false as const, error: { code: options.enable.code ?? 'enable-failed' } }
        : { ok: true as const, value: { application: (options.enable?.application ?? 'applied') as never } }
    },
  }
  return { manager, calls }
}

/** A context whose `remote.pluginManager` service is the fake. */
function contextWith(manager: unknown) {
  return {
    get: (key: string) => (key === 'remote.pluginManager' ? manager : undefined),
  } as never
}

describe('official side-chat install', () => {
  it('passes an argument object to listBundles (the 0.3 Remote gateway rejects zero arguments)', async () => {
    const { manager, calls } = managerWith({ bundles: [] })
    await ensureOfficialSidechat(contextWith(manager))
    expect(calls.list).toEqual([{}])
  })

  it('asks for the plugin version of this build’s DSH baseline', () => {
    expect(dshEngines()).toContain(`>=${OFFICIAL_SIDECHAT_VERSION}`)
  })

  it('installs a missing plugin with enablement in the same call', async () => {
    const { manager, calls } = managerWith({ bundles: [] })
    await expect(ensureOfficialSidechat(contextWith(manager))).resolves.toEqual({ kind: 'reload-required' })
    expect(calls.install[0]?.spec).toBe(`${PLUGIN}@${OFFICIAL_SIDECHAT_VERSION}`)
    expect(calls.install[0]?.options).toEqual({ enabled: true })
    expect(calls.enable).toEqual([])
  })

  it('only enables a plugin that is installed but disabled', async () => {
    const { manager, calls } = managerWith({ bundles: [{ name: PLUGIN, enabled: false, installed: true }] })
    await expect(ensureOfficialSidechat(contextWith(manager))).resolves.toEqual({ kind: 'reload-required' })
    expect(calls.enable).toEqual([PLUGIN])
    expect(calls.install).toEqual([])
  })

  it('reports an already-ready plugin without writing anything', async () => {
    const { manager, calls } = managerWith({ bundles: [{ name: PLUGIN, enabled: true, installed: true }] })
    await expect(ensureOfficialSidechat(contextWith(manager))).resolves.toEqual({ kind: 'ready' })
    expect(calls.install).toEqual([])
    expect(calls.enable).toEqual([])
  })

  it('passes a restart-required change through instead of claiming ready', async () => {
    const { manager } = managerWith({ bundles: [], install: { ok: true, application: 'restart-required' } })
    await expect(ensureOfficialSidechat(contextWith(manager))).resolves.toEqual({ kind: 'restart-required' })
  })

  it('reports a refused installation with its code', async () => {
    const { manager } = managerWith({ bundles: [], install: { ok: false, code: 'network' } })
    await expect(ensureOfficialSidechat(contextWith(manager))).resolves.toEqual({ kind: 'failed', message: 'network' })
  })

  it('reports a missing plugin-manager service instead of throwing', async () => {
    await expect(ensureOfficialSidechat(contextWith(undefined))).resolves.toEqual({
      kind: 'failed',
      message: 'plugin-manager-unavailable',
    })
  })
})
