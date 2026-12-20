/**
 * Lazy chunk loader for the client bundle.
 *
 * The heavy preview libraries (CodeMirror, mermaid, xterm, the non-zh/en
 * dictionaries) are package-local DSH chunks (`lib/client.<name>.js`). The
 * host module system owns their transport, caching, retry, and stylesheet
 * metadata. This module is only the typed request: `require.async` on the
 * factory `require` the client bundle receives.
 *
 * The host factory `require` is in scope in every bundle. The literal
 * relative-chunk `require.async` call sites below are intentional:
 * DSH's WebWorker packer discovers lazy chunks from those call sites.
 * Tests use the test-registry path instead of a real host require.
 */
import type { LazyChunkName } from '../../shared/client-chunks.ts'
import { LAZY_CHUNK_NAMES } from '../../shared/client-chunks.ts'

export type ChunkName = LazyChunkName

/** The module exports a chunk factory provides (namespace-ish record). */
export type ChunkExports = Record<string, unknown>

declare const require: {
  async: (specifier: string) => Promise<unknown>
}

/** Test-only loaders; production loads through the host module system. */
const testLoaders = new Map<ChunkName, () => Promise<ChunkExports>>()
const testCache = new Map<ChunkName, Promise<ChunkExports>>()

/** Test/dev hook: resolve a chunk without touching the host module system. */
export function registerChunkForTests(name: ChunkName, loader: () => Promise<ChunkExports>): void {
  testLoaders.set(name, loader)
  testCache.delete(name)
}

/** Drop test loaders and their cached results (tests / descriptor fixtures). */
export function resetChunks(): void {
  testLoaders.clear()
  testCache.clear()
}

/**
 * Load a package-local lazy chunk through the host module system.
 *
 * The host module system memoizes materialized chunks and invalidates them
 * on HMR, so this loader keeps no production cache. A failed request rejects
 * to the caller; the next caller can retry.
 * @param name - one of the package's lazy chunk names.
 * @returns the chunk module's exports.
 */
export async function loadChunk(name: ChunkName): Promise<ChunkExports> {
  if (!(LAZY_CHUNK_NAMES as readonly string[]).includes(name))
    throw new TypeError(`[dsh-better-sidebar] unknown lazy chunk "${String(name)}"`)

  const testLoader = testLoaders.get(name)
  if (testLoader !== undefined) {
    let pending = testCache.get(name)
    if (pending === undefined) {
      pending = testLoader().catch((error) => {
        testCache.delete(name)
        throw error
      })
      testCache.set(name, pending)
    }
    return await pending
  }

  if (typeof require === 'undefined' || typeof require.async !== 'function')
    throw new TypeError('[dsh-better-sidebar] host module require.async is unavailable')
  return await loadHostChunk(name)
}

/**
 * The literal call sites below are the contract with DSH's static lazy-chunk
 * scanner; do not replace them with a template-generated specifier.
 */
function loadHostChunk(name: ChunkName): Promise<ChunkExports> {
  switch (name) {
    case 'editor':
      return require.async('./client.editor.js') as Promise<ChunkExports>
    case 'mermaid':
      return require.async('./client.mermaid.js') as Promise<ChunkExports>
    case 'locale':
      return require.async('./client.locale.js') as Promise<ChunkExports>
    case 'terminal':
      return require.async('./client.terminal.js') as Promise<ChunkExports>
    default:
      throw new TypeError(`[dsh-better-sidebar] unknown lazy chunk "${String(name)}"`)
  }
}
