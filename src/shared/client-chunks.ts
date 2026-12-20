/**
 * Client bundle topology shared by the tsdown build, the browser chunk
 * loader, and the artifact tests.
 *
 * `CLIENT_EXTERNALS` are the frozen shell module-table ids. The lazy chunks
 * are package-local chunks served by DSH's client-modules carrier; the
 * shared locale runtime chunk is a synchronous dependency of the main entry
 * and every UI chunk that calls `t()`.
 */
export const CLIENT_EXTERNALS: readonly string[] = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  'cordis',
  '@deepseek-ai/dsh-client-ui-slots/client',
  '@deepseek-ai/dsh-client-ui-primitives/client',
] as const

/** Heavy client slices loaded through the host module system's relative chunk request. */
export const LAZY_CHUNK_NAMES = [
  'editor',
  'mermaid',
  'locale',
  'terminal',
] as const

export type LazyChunkName = (typeof LAZY_CHUNK_NAMES)[number]

/** Package-local chunk holding the single locales runtime module instance. */
export const SHARED_LOCALE_CHUNK = 'client.locales.js'

/** Relative specifier the module-system `require` uses for the shared chunk. */
export const SHARED_LOCALE_REQUIRE = `./${SHARED_LOCALE_CHUNK}`
