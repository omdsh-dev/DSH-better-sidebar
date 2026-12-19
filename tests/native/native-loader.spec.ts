/**
 * Loader fallback guarantees: a missing, corrupt, or wrong-shape native
 * binary must resolve to `undefined` so host callers transparently use the
 * pure-Node implementation instead of throwing during require().
 */
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { removeTree } from '../temp-tree.ts'

const tempDirs: string[] = []

function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-native-loader-'))
  tempDirs.push(dir)
  return dir
}

async function addonInEnv(env: { path?: string, disable?: string }): Promise<unknown> {
  const prevPath = process.env.DSH_BETTER_SIDEBAR_NATIVE_PATH
  const prevDisable = process.env.DSH_BETTER_SIDEBAR_DISABLE_NATIVE
  try {
    if (env.path === undefined)
      delete process.env.DSH_BETTER_SIDEBAR_NATIVE_PATH
    else process.env.DSH_BETTER_SIDEBAR_NATIVE_PATH = env.path
    if (env.disable === undefined)
      delete process.env.DSH_BETTER_SIDEBAR_DISABLE_NATIVE
    else process.env.DSH_BETTER_SIDEBAR_DISABLE_NATIVE = env.disable
    vi.resetModules()
    const mod = await import('../../src/host/native.ts')
    return mod.getNativeAddon()
  }
  finally {
    if (prevPath === undefined)
      delete process.env.DSH_BETTER_SIDEBAR_NATIVE_PATH
    else process.env.DSH_BETTER_SIDEBAR_NATIVE_PATH = prevPath
    if (prevDisable === undefined)
      delete process.env.DSH_BETTER_SIDEBAR_DISABLE_NATIVE
    else process.env.DSH_BETTER_SIDEBAR_DISABLE_NATIVE = prevDisable
  }
}

afterEach(() => {
  vi.resetModules()
  while (tempDirs.length > 0)
    removeTree(tempDirs.pop()!)
})

describe('native addon loader silent fallback', () => {
  it('returns undefined when the explicit binary path does not exist', async () => {
    const dir = makeTemp()
    expect(await addonInEnv({
path: join(dir, 'missing.node'),
})).toBeUndefined()
  })

  it('returns undefined when the binary is corrupt and require() throws', async () => {
    const dir = makeTemp()
    const corrupt = join(dir, 'corrupt.node')
    writeFileSync(corrupt, 'this is not a native addon')
    expect(await addonInEnv({ path: corrupt })).toBeUndefined()
  })

  it('returns undefined when a loadable module has the wrong contract signature or shape', async () => {
    const dir = makeTemp()
    const wrong = join(dir, 'wrong.cjs')
    writeFileSync(wrong, 'module.exports = { nativeContractSignature: () => "stale" }\n')
    expect(await addonInEnv({ path: wrong })).toBeUndefined()
  })

  it('returns undefined without attempting a load when native acceleration is disabled', async () => {
    const dir = makeTemp()
    expect(await addonInEnv({
path: join(dir, 'missing.node'),
disable: '1',
})).toBeUndefined()
  })
})
