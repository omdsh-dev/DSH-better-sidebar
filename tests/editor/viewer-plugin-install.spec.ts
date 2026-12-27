/**
 * One-click viewer plugin install through the host's plugin-manager Remote.
 * Pins the call contract (argument objects required by the Remote gateway),
 * the installed/disabled/fresh branches and every activation outcome, plus
 * the honest fallback when the host exposes no manager.
 */
import type { Context } from '../../src/shared/context-types.ts'
import { describe, expect, it, vi } from 'vitest'
import { ensureViewerPlugin, viewerPluginInstallAvailable } from '../../src/client/editor/viewer-plugin-install.ts'
import { builtinViewerPlugins } from '../../src/client/shell/plugins-viewers.ts'

const PLUGIN_ID = '@local/dsh-3d-viewer'
const entry3d = builtinViewerPlugins.find(entry => entry.id === PLUGIN_ID)!

function ctxWith(manager: unknown): Context {
  return {
    get: (key: string) => key === 'remote.pluginManager'
      ? manager
      : undefined,
  } as unknown as Context
}

interface ManagerOptions {
  bundles?: Array<{ name: string, enabled: boolean, installed: boolean }>
  list?: { ok: boolean, code?: string }
  install?: { ok: boolean, application?: string, code?: string }
  enable?: { ok: boolean, application?: string, code?: string }
}

function changeResult(response: { ok: boolean, application?: string, code?: string }, fallback: string) {
  if (!response.ok)
    return failure(response.code ?? fallback)
  return {
    ok: true as const,
    value: {
      application: (response.application ?? 'applied') as never,
      ...(response.code === undefined
        ? {}
        : errorPart(response.code)),
    },
  }
}

function failure(code: string) {
  return {
    ok: false as const,
    error: { code },
  }
}

function errorPart(code: string) {
  return {
    error: { code },
  }
}

function makeManager(options: ManagerOptions = {}) {
  const calls = {
    list: [] as unknown[],
    install: [] as Array<{ spec: string, options: unknown }>,
    enable: [] as Array<{ name: string, enabled: boolean }>,
  }
  const manager = {
    listBundles: async (listOptions: unknown) => {
      calls.list.push(listOptions)
      return options.list?.ok === false
        ? failure(options.list.code ?? 'list-failed')
        : { ok: true as const, value: options.bundles ?? [] }
    },
    installBundle: async (spec: string, installOptions: unknown) => {
      calls.install.push({ spec, options: installOptions })
      return changeResult(options.install ?? { ok: true }, 'install-failed')
    },
    setBundleEnabled: async (name: string, enabled: boolean) => {
      calls.enable.push({ name, enabled })
      return changeResult(options.enable ?? { ok: true }, 'enable-failed')
    },
  }
  return { manager, calls }
}

describe('viewerPluginInstallAvailable', () => {
  it('requires both the plugin-manager namespace and an entry install spec', () => {
    const { manager } = makeManager()
    expect(viewerPluginInstallAvailable(ctxWith(manager), entry3d)).toBe(true)
    expect(viewerPluginInstallAvailable(ctxWith(undefined), entry3d)).toBe(false)
    expect(viewerPluginInstallAvailable(ctxWith(manager), {
      ...entry3d,
      installSpec: undefined,
    })).toBe(false)
    const throwing = {
      get: () => { throw new Error('unavailable') },
    } as unknown as Context
    expect(viewerPluginInstallAvailable(throwing, entry3d)).toBe(false)
  })
})

describe('ensureViewerPlugin', () => {
  it('degrades to unavailable without a plugin manager or install spec', async () => {
    await expect(ensureViewerPlugin(ctxWith(undefined), entry3d)).resolves.toEqual({ kind: 'unavailable' })
    const { manager, calls } = makeManager()
    await expect(ensureViewerPlugin(ctxWith(manager), {
      ...entry3d,
      installSpec: '',
    })).resolves.toEqual({ kind: 'unavailable' })
    expect(calls.list).toEqual([])
    expect(calls.install).toEqual([])
  })

  it('installs a fresh bundle with enabled:true and asks for a page reload', async () => {
    const { manager, calls } = makeManager({
      install: { ok: true, application: 'applied' },
    })
    await expect(ensureViewerPlugin(ctxWith(manager), entry3d)).resolves.toEqual({ kind: 'reload-required' })
    expect(calls.list).toEqual([
      {
        names: [PLUGIN_ID],
      },
    ])
    expect(calls.install).toEqual([
      {
        spec: 'https://github.com/pinion05/dsh-3d-viewer.git',
        options: { enabled: true },
      },
    ])
    expect(calls.enable).toEqual([])
  })

  it.each([
    [
      'restart-required',
      { kind: 'restart-required' },
    ],
    [
      'overridden',
      { kind: 'reload-required' },
    ],
  ] as const)('maps a fresh-install application=%s outcome', async (application, expected) => {
    const { manager } = makeManager({
      install: { ok: true, application },
    })
    await expect(ensureViewerPlugin(ctxWith(manager), entry3d)).resolves.toEqual(expected)
  })

  it('reports a failed or cancelled installation instead of claiming success', async () => {
    await expect(ensureViewerPlugin(
      ctxWith(makeManager({
        install: { ok: true, application: 'failed', code: 'incompatible-version' },
      }).manager),
      entry3d,
    )).resolves.toEqual({ kind: 'failed', message: 'incompatible-version' })
    await expect(ensureViewerPlugin(
      ctxWith(makeManager({
        install: { ok: true, application: 'cancelled' },
      }).manager),
      entry3d,
    )).resolves.toEqual({ kind: 'failed', message: 'cancelled' })
    await expect(ensureViewerPlugin(
      ctxWith(makeManager({
        install: { ok: false, code: 'not-found' },
      }).manager),
      entry3d,
    )).resolves.toEqual({ kind: 'failed', message: 'not-found' })
  })

  it('enables an installed-but-disabled bundle without reinstalling it', async () => {
    const { manager, calls } = makeManager({
      bundles: [
        {
          name: PLUGIN_ID,
          enabled: false,
          installed: true,
        },
      ],
      enable: { ok: true, application: 'applied' },
    })
    await expect(ensureViewerPlugin(ctxWith(manager), entry3d)).resolves.toEqual({ kind: 'reload-required' })
    expect(calls.enable).toEqual([
      {
        name: PLUGIN_ID,
        enabled: true,
      },
    ])
    expect(calls.install).toEqual([])
  })

  it('maps enable failures and restart outcomes honestly', async () => {
    await expect(ensureViewerPlugin(
      ctxWith(makeManager({
        bundles: [
          {
            name: PLUGIN_ID,
            enabled: false,
            installed: true,
          },
        ],
        enable: { ok: true, application: 'restart-required' },
      }).manager),
      entry3d,
    )).resolves.toEqual({ kind: 'restart-required' })
    await expect(ensureViewerPlugin(
      ctxWith(makeManager({
        bundles: [
          {
            name: PLUGIN_ID,
            enabled: false,
            installed: true,
          },
        ],
        enable: { ok: false, code: 'enable-failed' },
      }).manager),
      entry3d,
    )).resolves.toEqual({ kind: 'failed', message: 'enable-failed' })
  })

  it('treats an already installed and enabled bundle as needing a reload', async () => {
    const { manager, calls } = makeManager({
      bundles: [
        {
          name: PLUGIN_ID,
          enabled: true,
          installed: true,
        },
      ],
    })
    await expect(ensureViewerPlugin(ctxWith(manager), entry3d)).resolves.toEqual({ kind: 'reload-required' })
    expect(calls.install).toEqual([])
    expect(calls.enable).toEqual([])
  })

  it('surfaces list failures and thrown errors as failures', async () => {
    const { manager } = makeManager({
      list: { ok: false, code: 'network' },
    })
    await expect(ensureViewerPlugin(
      ctxWith(manager),
      entry3d,
    )).resolves.toEqual({ kind: 'failed', message: 'network' })
    const throwing = {
      listBundles: vi.fn(async () => { throw new Error('transport down') }),
    }
    await expect(ensureViewerPlugin(ctxWith(throwing), entry3d)).resolves.toEqual({
      kind: 'failed',
      message: 'transport down',
    })
  })

  it('prefers the Host diagnostic over the generic error code when present', async () => {
    const manager = {
      listBundles: async () => ({ ok: true as const, value: [] }),
      installBundle: async () => ({
        ok: true as const,
        value: {
          application: 'failed' as const,
          error: {
            code: 'operation-error',
            diagnostic: 'git ls-remote timed out',
          },
        },
      }),
    }
    await expect(ensureViewerPlugin(ctxWith(manager), entry3d)).resolves.toEqual({
      kind: 'failed',
      message: 'git ls-remote timed out',
    })
  })
})
